// Takes clean, same-size screenshots for the README and the portfolio.
// Needs the API (with fresh demo data) and the dev server running.
// Usage: node scripts/screenshots.mjs   (set PW_CHANNEL=msedge to use the installed Edge)
// Note: it makes one real booking as the demo customer.
import { chromium } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const base = process.env.E2E_BASE_URL ?? "http://localhost:5175";
const out = fileURLToPath(new URL("../../docs/screenshots/", import.meta.url));
await mkdir(out, { recursive: true });

const browser = await chromium.launch({ channel: process.env.PW_CHANNEL || undefined });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, timezoneId: "Asia/Jakarta", locale: "id-ID" });
const page = await context.newPage();
const shot = (name, opts = {}) => page.screenshot({ path: `${out}${name}.png`, ...opts });
const settle = async () => {
  await page.waitForLoadState("networkidle");
  await page.mouse.move(0, 0);
  await page.waitForTimeout(400);
};
const jakarta = (n) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date(Date.now() + n * 86_400_000));

/** Picks the first two free hours in a row on a court, from 16.00 if possible. */
async function pickTwo(courtId) {
  const hour = await page.evaluate((id) => {
    const free = new Set([...document.querySelectorAll(`[data-slot^="${id}-"][data-status=free]`)].map((b) => Number(b.dataset.slot.split("-")[1])));
    const hours = [...free].sort((a, b) => a - b);
    return hours.find((h) => h >= 16 && free.has(h + 1)) ?? hours.find((h) => free.has(h + 1));
  }, courtId);
  await page.locator(`[data-slot="${courtId}-${hour}"]`).click();
  // Let the first click reach the URL before extending the selection.
  await page.getByRole("region", { name: "Pilihan kamu" }).waitFor();
  await page.locator(`[data-slot="${courtId}-${hour + 1}"]`).click();
  await page.getByText("2 jam", { exact: true }).waitFor();
}

await page.goto(`${base}/masuk`);
await settle();
await shot("04-login");

// Customer: the schedule with a selection, then the booking.
await page.getByRole("button", { name: /Masuk sebagai Pelanggan/ }).click();
await page.waitForURL((u) => !u.pathname.startsWith("/masuk"));
await page.goto(`${base}/?tanggal=${jakarta(2)}`);
await page.locator("[data-status=mine]").first().waitFor();
await pickTwo(1);
await settle();
await shot("01-schedule");

await page.getByRole("button", { name: "Pesan", exact: true }).click();
await page.getByRole("dialog").getByRole("button", { name: /^Pesan · / }).click();
await page.getByText("Booking berhasil dibuat.").waitFor();
await settle();
await shot("02-booking");

await page.goto(`${base}/booking-saya`);
await page.getByText("Menunggu pembayaran").first().waitFor();
await settle();
await shot("03-my-bookings");

// Admin: dashboard, schedule with names, booking list.
await page.getByRole("button", { name: "Keluar" }).click();
await page.goto(`${base}/masuk`);
await page.getByRole("button", { name: /Masuk sebagai Admin/ }).click();
await page.getByText("Okupansi per lapangan").waitFor();
await settle();
await shot("05-dashboard", { fullPage: true });

await page.goto(`${base}/?tanggal=${jakarta(1)}`);
await page.locator("table").waitFor();
await settle();
await shot("06-admin-schedule");

await page.goto(`${base}/admin/booking?status=active&rentang=next7`);
await page.locator("tbody tr").first().waitFor();
await settle();
await shot("07-admin-bookings");

// Phone: the customer schedule as a list.
await page.getByRole("button", { name: "Keluar" }).click();
await page.setViewportSize({ width: 390, height: 844 });
await page.goto(`${base}/?tanggal=${jakarta(1)}`);
await page.getByRole("group", { name: "Pilih lapangan" }).waitFor();
await settle();
await shot("08-mobile");

await browser.close();
console.log(`Saved screenshots to ${out}`);
