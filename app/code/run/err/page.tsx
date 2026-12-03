import Link from "next/link";
import { LogIn } from "lucide-react";

export default function PreviewLoginErrorPage() {
  return <main className="code-preview-auth-error">
    <section>
      <span className="code-preview-auth-error-icon"><LogIn size={22} /></span>
      <h1>Anda belum login</h1>
      <p>Silakan login untuk membuat dan membuka preview. Sesi login Anda mungkin sudah berakhir.</p>
      <Link href="/login?next=%2Fcode%2Frun">Login sekarang</Link>
    </section>
  </main>;
}
