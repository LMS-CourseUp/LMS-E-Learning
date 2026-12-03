import { getRequestUser } from "@/lib/auth";
import { json } from "@/lib/http";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const user = await getRequestUser(request);
  if (!user) return json({ error: "Silakan masuk untuk menjalankan PHP." }, 401);
  return json({ error: "PHP sekarang dijalankan secara lokal dengan WebAssembly di browser." }, 410);
}
