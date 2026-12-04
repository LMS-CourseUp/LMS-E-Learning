import Link from "next/link";
import { ArrowRight, House, SearchX } from "lucide-react";

export default function NotFound() {
  return (
    <main className="not-found-page">
      <section className="not-found-card">
        <div className="not-found-brandline">
          <span>COURSEUP</span>
          <span>ERROR / 404</span>
        </div>
        <div className="not-found-art" aria-hidden="true">
          <span>404</span>
          <SearchX />
        </div>
        <p className="not-found-eyebrow">HALAMAN TIDAK DITEMUKAN</p>
        <h1>Sepertinya halaman ini tidak ada.</h1>
        <p className="not-found-description">
          Alamat mungkin salah atau halaman yang kamu cari sudah dipindahkan.
        </p>
        <div className="not-found-actions">
          <Link className="button button-primary" href="/">
            <House size={16} aria-hidden="true" />
            Kembali ke beranda
          </Link>
          <Link className="button button-secondary" href="/dashboard">
            Buka dashboard
            <ArrowRight size={16} aria-hidden="true" />
          </Link>
        </div>
      </section>
    </main>
  );
}
