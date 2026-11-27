import Link from "next/link";
import { FileQuestion } from "lucide-react";

export default function NotFound() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-canvas px-6 text-center">
      <FileQuestion className="h-10 w-10 text-ink-muted" />
      <h1 className="mt-3 text-lg font-semibold text-ink">
        Halaman tidak ditemukan
      </h1>
      <p className="mt-1 text-sm text-ink-secondary">
        Tautan yang Anda buka tidak tersedia.
      </p>
      <Link
        href="/"
        className="mt-4 rounded-md bg-brand px-3 py-2 text-sm font-medium text-white transition-colors hover:bg-[#1c72c7]"
      >
        Kembali ke dashboard
      </Link>
    </div>
  );
}
