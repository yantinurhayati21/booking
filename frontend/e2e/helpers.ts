import { expect, type APIRequestContext, type Page } from "@playwright/test";

// Public demo accounts created by the API seed (see backend/internal/seed).
export const ADMIN = { email: "admin@sewalapang.test", password: "demo12345" };
export const CUSTOMER = { email: "rina@sewalapang.test", password: "demo12345" };

const API = process.env.E2E_API_URL ?? "http://localhost:8082";

/** A suffix that is unique per call, so each test works on its own data. */
export const uid = () => (Date.now().toString(36) + Math.floor(Math.random() * 1296).toString(36)).toUpperCase().slice(-7);

export async function signIn(page: Page, who: { email: string; password: string }) {
  await page.goto("/masuk");
  await page.getByLabel("Email").fill(who.email);
  await page.getByLabel("Kata sandi").fill(who.password);
  await page.getByRole("button", { name: "Masuk", exact: true }).click();
  await expect(page).not.toHaveURL(/\/masuk/);
}

async function token(request: APIRequestContext, who: { email: string; password: string }) {
  const res = await request.post(`${API}/api/auth/login`, { data: who });
  expect(res.status()).toBe(200);
  return (await res.json()).token as string;
}

/** A court only this test uses (sorted last), so its slots are all free. */
export async function makeCourt(request: APIRequestContext, price = 100_000, peak = 150_000) {
  const name = `Uji ${uid()}`;
  const res = await request.post(`${API}/api/courts`, {
    headers: { Authorization: `Bearer ${await token(request, ADMIN)}` },
    data: { name, sport: "futsal", price_hour: price, peak_price_hour: peak, sort_order: 99 },
  });
  expect(res.status()).toBe(201);
  return (await res.json()) as { id: number; name: string };
}

/** Registers a new customer through the API and returns their credentials. */
export async function makeCustomer(request: APIRequestContext) {
  const id = uid();
  const creds = { email: `e2e-${id.toLowerCase()}@test.local`, password: "password123" };
  const res = await request.post(`${API}/api/auth/register`, {
    data: { name: `Penguji ${id}`, phone: `0813${String(Date.now()).slice(-8)}`, ...creds },
  });
  expect(res.status()).toBe(201);
  const body = await res.json();
  return { ...creds, name: body.user.name as string, token: body.token as string };
}

export async function bookViaApi(request: APIRequestContext, tok: string, court: number, date: string, hour: number, hours = 1) {
  return request.post(`${API}/api/bookings`, { headers: { Authorization: `Bearer ${tok}` }, data: { court_id: court, date, start_hour: hour, hours } });
}

/** A date n days from today in Jakarta, as YYYY-MM-DD. */
export function jakartaDate(n: number) {
  const d = new Date(Date.now() + n * 86_400_000);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(d);
}

export const isWeekend = (date: string) => [0, 6].includes(new Date(`${date}T12:00:00Z`).getUTCDay());

/**
 * Picks `hours` hours from `from` by clicking the first cell, then extending.
 * Waits for each step to show in the selection bar, as a person would: the
 * selection lives in the URL, and a second click before the first one's URL
 * update lands would start a new selection instead of extending it.
 */
export async function pick(page: Page, court: string, from: number, hours = 1) {
  const h = (x: number) => `${String(x).padStart(2, "0")}.00`;
  const bar = page.getByRole("region", { name: "Pilihan kamu" });
  for (let i = 0; i < hours; i++) {
    await slot(page, court, from + i).click();
    await expect(bar).toContainText(`${h(from)}–${h(from + i + 1)}`);
  }
}

/**
 * The schedule cell that starts at an hour, e.g. slot(page, "Uji ABC", 16).
 * A booking of several hours is one cell ("16.00–18.00"), so only the start is matched.
 */
export function slot(page: Page, court: string, hour: number) {
  return page.getByRole("button", { name: new RegExp(`^${court}, ${String(hour).padStart(2, "0")}\\.00–`) });
}
