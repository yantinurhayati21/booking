// Command api runs the SewaLapang REST API.
package main

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"sync/atomic"
	"syscall"
	"time"
	_ "time/tzdata" // the container image has no timezone files; embed them

	"github.com/yantinurhayati21/booking/backend/internal/api"
	"github.com/yantinurhayati21/booking/backend/internal/auth"
	"github.com/yantinurhayati21/booking/backend/internal/config"
	"github.com/yantinurhayati21/booking/backend/internal/db"
	"github.com/yantinurhayati21/booking/backend/internal/demo"
	"github.com/yantinurhayati21/booking/backend/internal/domain"
	"github.com/yantinurhayati21/booking/backend/internal/seed"
	"github.com/yantinurhayati21/booking/backend/internal/store"
)

func main() {
	log := slog.New(slog.NewTextHandler(os.Stdout, nil))
	if err := run(log); err != nil {
		log.Error("fatal", "err", err)
		os.Exit(1)
	}
}

func run(log *slog.Logger) error {
	cfg, err := config.Load()
	if err != nil {
		return err
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	pool, err := db.Connect(ctx, cfg.DatabaseURL, log)
	if err != nil {
		return err
	}
	defer pool.Close()
	st := store.New(pool, cfg.Timezone)
	loc, _ := time.LoadLocation(cfg.Timezone) // validated by config.Load
	venue := domain.DefaultVenue(loc)

	setup := func(ctx context.Context) error {
		if err := db.Migrate(ctx, pool); err != nil {
			return err
		}
		if !cfg.SeedDemo {
			return nil
		}
		seeded, err := seed.Run(ctx, st, cfg.Timezone)
		if err != nil {
			return err
		}
		if seeded {
			log.Info("demo venue created", "admin", seed.AdminEmail, "customer", seed.CustomerEmail)
		}
		return nil
	}

	// Listen before the database is ready: a serverless host gives up on a
	// server that does not accept connections within seconds, and a daily
	// reset can take longer. Until setup is done every request gets a 503.
	var ready atomic.Bool
	router := api.NewRouter(api.Deps{
		Store:       st,
		Tokens:      auth.NewTokenManager(cfg.JWTSecret, 7*24*time.Hour),
		Logger:      log,
		CORSOrigins: cfg.CORSOrigins,
		Venue:       venue,
		MaxPending:  3,
	})
	handler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if ready.Load() {
			router.ServeHTTP(w, r)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Retry-After", "5")
		w.WriteHeader(http.StatusServiceUnavailable)
		_, _ = w.Write([]byte(`{"status":"starting"}`))
	})

	srv := &http.Server{
		Addr:              ":" + cfg.Port,
		Handler:           handler,
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       15 * time.Second,
		WriteTimeout:      30 * time.Second,
		IdleTimeout:       60 * time.Second,
	}
	errCh := make(chan error, 1)
	go func() {
		log.Info("api listening", "addr", srv.Addr, "env", cfg.Env, "timezone", cfg.Timezone)
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			errCh <- err
		}
		close(errCh)
	}()

	if cfg.DemoResetDaily {
		err = demo.Start(ctx, pool, loc, setup, log)
	} else {
		err = setup(ctx)
	}
	if err != nil {
		return err
	}
	ready.Store(true)

	// Release unpaid holds every minute, even when nobody is browsing.
	go func() {
		t := time.NewTicker(time.Minute)
		defer t.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-t.C:
				if n, err := st.ExpireHolds(ctx); err != nil {
					log.Error("expire holds", "err", err)
				} else if n > 0 {
					log.Info("released unpaid bookings", "count", n)
				}
			}
		}
	}()

	select {
	case err := <-errCh:
		return err
	case <-ctx.Done():
	}
	log.Info("shutting down")
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	return srv.Shutdown(shutdownCtx)
}
