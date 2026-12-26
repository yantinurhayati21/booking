import { expect, test } from "@playwright/test";
import { ADMIN, CUSTOMER, jakartaDate, makeCourt, pick, signIn, uid } from "./helpers";

test.describe("Sign in, sign up and roles", () => {
  test("admin lands on the dashboard @smoke", async ({ page }) => {
    await signIn(page, ADMIN);
    await expect(page).toHaveURL("/admin");
    await expect(page.getByText("Pendapatan harian")).toBeVisible();
    await expect(page.getByRole("img", { name: /Grafik pendapatan harian/ })).toBeVisible();
    await expect(page.getByRole("img", { name: /Peta okupansi/ })).toBeVisible();
  });

  test("a new customer can sign up and lands on the schedule @smoke", async ({ page }) => {
    await page.goto("/daftar");
    // Empty form: one message per field, focus on the first.
    await page.getByRole("button", { name: "Daftar", exact: true }).click();
    await expect(page.getByText("Nama 2-80 karakter")).toBeVisible();
    await expect(page.getByText(/Nomor HP tidak valid/)).toBeVisible();
    await expect(page.getByLabel("Nama lengkap")).toBeFocused();

    const id = uid().toLowerCase();
    await page.getByLabel("Nama lengkap").fill("Penguji Daftar");
    await page.getByLabel("Email").fill(`daftar-${id}@test.local`);
    await page.getByLabel("Nomor HP").fill("+62 812 3456 7890");
    await page.getByLabel("Kata sandi").fill("password123");
    await page.getByRole("button", { name: "Daftar", exact: true }).click();
    await expect(page).toHaveURL("/");
    await expect(page.getByRole("link", { name: "Booking saya" }).first()).toBeVisible();
  });

  test("signing up with an email that exists says so on the email field", async ({ page }) => {
    await page.goto("/daftar");
    await page.getByLabel("Nama lengkap").fill("Rina Lagi");
    await page.getByLabel("Email").fill("RINA@sewalapang.test");
    await page.getByLabel("Nomor HP").fill("081234567899");
    await page.getByLabel("Kata sandi").fill("password123");
    await page.getByRole("button", { name: "Daftar", exact: true }).click();
    await expect(page.getByText("Email ini sudah terdaftar. Silakan masuk.")).toBeVisible();
    await expect(page.getByLabel("Email")).toBeFocused();
  });

  test("wrong password shows an error and stays on sign in", async ({ page }) => {
    await page.goto("/masuk");
    await page.getByLabel("Email").fill(CUSTOMER.email);
    await page.getByLabel("Kata sandi").fill("salah-sekali");
    await page.getByRole("button", { name: "Masuk", exact: true }).click();
    await expect(page.getByRole("alert")).toHaveText("Email atau kata sandi salah");
    await expect(page).toHaveURL(/\/masuk/);
  });

  test("customers cannot open admin pages", async ({ page }) => {
    await signIn(page, CUSTOMER);
    for (const path of ["/admin", "/admin/booking", "/admin/lapangan"]) {
      await page.goto(path);
      await expect(page).toHaveURL("/");
    }
    await expect(page.getByRole("link", { name: "Dashboard" })).toHaveCount(0);
  });

  test("a guest's picked slot survives signing in", async ({ page, request }) => {
    const court = await makeCourt(request);
    const date = jakartaDate(2);
    await page.goto(`/?tanggal=${date}`);
    await pick(page, court.name, 10, 2);
    await page.getByRole("button", { name: "Masuk untuk memesan" }).click();

    await expect(page).toHaveURL(/\/masuk/);
    await expect(page.getByText(/Jam yang kamu pilih tetap tersimpan/)).toBeVisible();
    await page.getByRole("button", { name: /Masuk sebagai Pelanggan/ }).click();

    await expect(page).toHaveURL(new RegExp(`tanggal=${date}.*lapangan=${court.id}.*jam=10.*durasi=2`));
    await expect(page.getByRole("region", { name: "Pilihan kamu" })).toContainText("10.00–12.00");
    await expect(page.getByRole("button", { name: "Pesan", exact: true })).toBeVisible();
  });

  test("signing out from a protected page returns to the schedule", async ({ page }) => {
    await signIn(page, CUSTOMER);
    await page.goto("/booking-saya");
    await page.getByRole("button", { name: "Keluar" }).click();
    await expect(page).toHaveURL("/");
    await expect(page.getByRole("link", { name: "Masuk" })).toBeVisible();
    // Later, a protected page asks the guest to sign in as usual.
    await page.goto("/booking-saya");
    await expect(page).toHaveURL(/\/masuk/);
  });
});
