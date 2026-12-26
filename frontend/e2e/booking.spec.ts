import { expect, test } from "@playwright/test";
import { ADMIN, bookViaApi, isWeekend, jakartaDate, makeCourt, makeCustomer, pick, signIn, slot } from "./helpers";

const rp = (v: number) => `Rp ${new Intl.NumberFormat("id-ID").format(v)}`;

test.describe("Booking", () => {
  test("customer books 16.00-18.00, sees it pending, then cancels it", async ({ page, request }) => {
    const court = await makeCourt(request, 100_000, 150_000);
    const me = await makeCustomer(request);
    const date = jakartaDate(3);
    // 16.00 is a normal hour on weekdays, 17.00 is peak. Weekends are peak all day.
    const total = isWeekend(date) ? 300_000 : 250_000;

    await signIn(page, me);
    await page.goto(`/?tanggal=${date}`);
    await pick(page, court.name, 16, 2);
    await expect(page.getByTestId("selection-total")).toHaveText(rp(total));

    await page.getByRole("button", { name: "Pesan", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Konfirmasi booking" });
    await expect(dialog).toContainText("16.00–18.00 · 2 jam");
    await dialog.getByLabel(/Catatan/).fill("Bawa bola sendiri");
    await dialog.getByRole("button", { name: `Pesan · ${rp(total)}` }).click();

    await expect(page).toHaveURL(/\/booking\/\d+/);
    await expect(page.getByText("Booking berhasil dibuat.")).toBeVisible();
    await expect(page.getByText("Menunggu pembayaran")).toBeVisible();
    await expect(page.getByText(/Bayar sebelum/)).toBeVisible();
    const code = (await page.getByTestId("booking-code").textContent())!;
    expect(code).toMatch(/^SL-[A-Z2-9]{6}$/);

    // On the schedule it is marked as the customer's own booking.
    await page.goto(`/?tanggal=${date}`);
    await expect(slot(page, court.name, 16)).toHaveAttribute("data-status", "mine");

    await page.goto("/booking-saya");
    const card = page.getByRole("link", { name: new RegExp(code) });
    await expect(card).toContainText("Menunggu pembayaran");
    await card.click();

    await page.getByRole("button", { name: "Batalkan booking" }).click();
    await page.getByRole("dialog", { name: "Batalkan booking?" }).getByRole("button", { name: "Ya, batalkan" }).click();
    await expect(page.getByText(/oleh pemesan/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Batalkan booking" })).toHaveCount(0);

    await page.goto(`/?tanggal=${date}`);
    await expect(slot(page, court.name, 16)).toHaveAttribute("data-status", "free");
  });

  test("if someone else books the slot first, the customer is told and picks again", async ({ page, request }) => {
    const court = await makeCourt(request);
    const [me, other] = await Promise.all([makeCustomer(request), makeCustomer(request)]);
    const date = jakartaDate(4);

    await signIn(page, me);
    await page.goto(`/?tanggal=${date}`);
    await slot(page, court.name, 19).click();
    await page.getByRole("button", { name: "Pesan", exact: true }).click();

    // While the dialog is open, another customer takes 19.00.
    expect((await bookViaApi(request, other.token, court.id, date, 19)).status()).toBe(201);
    await page.getByRole("dialog").getByRole("button", { name: /^Pesan · / }).click();

    await expect(page.getByRole("status").filter({ hasText: "baru saja dipesan orang lain" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Pilihan kamu" })).toHaveCount(0);
    await expect(slot(page, court.name, 19)).toHaveAttribute("data-status", "held");
  });

  test("a held slot cannot be picked and an adjacent hour still can", async ({ page, request }) => {
    const court = await makeCourt(request);
    const [me, other] = await Promise.all([makeCustomer(request), makeCustomer(request)]);
    const date = jakartaDate(5);
    expect((await bookViaApi(request, other.token, court.id, date, 9, 2)).status()).toBe(201);

    await signIn(page, me);
    await page.goto(`/?tanggal=${date}`);
    await expect(slot(page, court.name, 9)).toBeDisabled();
    await expect(slot(page, court.name, 10)).toBeDisabled();
    await slot(page, court.name, 11).click();
    // 10.00 is taken, so the selection cannot grow to the left; + grows it to the right.
    await page.getByRole("button", { name: "Tambah satu jam" }).click();
    await expect(page.getByRole("region", { name: "Pilihan kamu" })).toContainText("11.00–13.00");
  });

  test("admin confirms a payment from the schedule and records a walk-in", async ({ page, request }) => {
    const court = await makeCourt(request, 120_000, 120_000);
    const customer = await makeCustomer(request);
    const date = jakartaDate(2);
    expect((await bookViaApi(request, customer.token, court.id, date, 8)).status()).toBe(201);

    await signIn(page, ADMIN);
    await page.goto(`/?tanggal=${date}`);
    // Admins see who booked.
    const held = slot(page, court.name, 8);
    await expect(held).toContainText(customer.name);
    await held.click();
    const quick = page.getByRole("dialog");
    await expect(quick).toContainText("Menunggu pembayaran");
    await quick.getByRole("button", { name: "Konfirmasi pembayaran" }).click();
    await expect(quick).toContainText("Lunas");
    await quick.getByRole("button", { name: "Tutup" }).click();
    await expect(slot(page, court.name, 8)).toHaveAttribute("data-status", "booked");

    // Walk-in: needs a name, is saved as paid.
    await slot(page, court.name, 14).click();
    await page.getByRole("button", { name: "Pesan", exact: true }).click();
    const walkIn = page.getByRole("dialog", { name: /Catat booking/ });
    await walkIn.getByRole("button", { name: "Simpan, sudah dibayar" }).click();
    await expect(walkIn.getByText("Isi nama pemesan")).toBeVisible();
    await walkIn.getByLabel("Nama pemesan").fill("Pak Joko");
    await walkIn.getByLabel(/Nomor HP/).fill("0812 9876 0002");
    await walkIn.getByRole("button", { name: "Simpan, sudah dibayar" }).click();
    await expect(page.getByText(/Booking SL-[A-Z2-9]{6} tersimpan dan sudah lunas/)).toBeVisible();
    await expect(slot(page, court.name, 14)).toContainText("Pak Joko");
  });

  test("admin finds a booking in the list and cancels it with a reason", async ({ page, request }) => {
    const court = await makeCourt(request);
    const customer = await makeCustomer(request);
    const date = jakartaDate(6);
    const res = await bookViaApi(request, customer.token, court.id, date, 20);
    const { code } = await res.json();

    await signIn(page, ADMIN);
    await page.goto("/admin/booking");
    await page.getByPlaceholder("Cari kode, nama, atau nomor HP").fill(code);
    await expect(page).toHaveURL(new RegExp(`q=${code}`));
    await expect(page.getByRole("row")).toHaveCount(2);
    await page.getByRole("link", { name: code }).click();

    await page.getByRole("button", { name: "Batalkan booking" }).click();
    const dialog = page.getByRole("dialog", { name: "Batalkan booking?" });
    await dialog.getByRole("button", { name: "Ya, batalkan" }).click();
    await expect(dialog.getByText("Tulis alasan pembatalan, akan dilihat pemesan")).toBeVisible();
    await dialog.getByLabel(/Alasan/).fill("Lapangan diperbaiki");
    await dialog.getByRole("button", { name: "Ya, batalkan" }).click();
    await expect(page.getByText(/oleh admin: Lapangan diperbaiki/)).toBeVisible();
  });
});
