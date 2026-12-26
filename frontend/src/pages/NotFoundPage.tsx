import { Link } from "react-router";
import { EmptyState } from "../components/ui";

export default function NotFoundPage() {
  return (
    <EmptyState
      title="Halaman tidak ditemukan"
      text="Alamat yang kamu buka tidak ada atau sudah dipindah."
      action={
        <Link to="/" className="text-sm font-medium text-brand-700 underline underline-offset-2">
          Kembali ke jadwal
        </Link>
      }
    />
  );
}
