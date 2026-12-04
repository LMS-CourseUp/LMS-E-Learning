import type { RowDataPacket } from "mysql2/promise";
import { z } from "zod";
import { getRequestUser } from "@/lib/auth";
import { execute, queryRows } from "@/lib/db";
import { json, readJsonLimited } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type ProfileRow = RowDataPacket & {
  id: number;
  username: string;
  email: string;
  full_name: string;
  profile_photo: string;
  gender: string | null;
  birth_place: string | null;
  birth_date: string | null;
  address: string | null;
  phone: string | null;
};

const profilePatchSchema = z.object({
  full_name: z.string().trim().min(1).max(150),
  email: z.email().max(150).transform((value) => value.trim().toLowerCase()),
  gender: z.enum(["", "Perempuan", "Laki-laki"]).optional(),
  birth_place: z.string().trim().max(150).optional(),
  birth_date: z.union([z.literal(""), z.iso.date()]).optional(),
  address: z.string().trim().max(2000).optional(),
  phone: z.string().trim().max(30).optional(),
  profile_photo_url: z.string().max(2000).optional(),
}).strict();

async function getProfile(request: Request) {
  const user = await getRequestUser(request);
  if (!user) return json({ error: "Silakan masuk terlebih dahulu." }, 401, { "Cache-Control": "no-store" });
  if (user.role !== "student") return json({ error: "Akses tidak diizinkan." }, 403, { "Cache-Control": "no-store" });

  const rows = await queryRows<ProfileRow[]>(
    "SELECT id, username, email, full_name, profile_photo, gender, birth_place, DATE_FORMAT(birth_date, '%Y-%m-%d') AS birth_date, address, phone FROM users WHERE id = ? LIMIT 1",
    [user.id],
  );
  const profile = rows[0];
  if (!profile) return json({ error: "Profil tidak ditemukan." }, 404, { "Cache-Control": "no-store" });
  return json({ user: profile }, 200, { "Cache-Control": "no-store" });
}

async function updateProfile(request: Request) {
  const user = await getRequestUser(request);
  if (!user) return json({ error: "Silakan masuk terlebih dahulu." }, 401);
  if (user.role !== "student") return json({ error: "Akses tidak diizinkan." }, 403);

  let body: Record<string, unknown> | null;
  try {
    body = await readJsonLimited(request, 8_192);
  } catch {
    return json({ error: "Ukuran permintaan profil terlalu besar." }, 413);
  }
  const parsed = profilePatchSchema.safeParse(body);
  if (!parsed.success) return json({ error: "Data profil tidak valid. Periksa kembali isian Anda." }, 422);

  const duplicate = await queryRows<(RowDataPacket & { id: number })[]>(
    "SELECT id FROM users WHERE email = ? AND id <> ? LIMIT 1",
    [parsed.data.email, user.id],
  );
  if (duplicate.length) return json({ error: "Email sudah digunakan." }, 409);

  let photo = user.profile_photo;
  if (parsed.data.profile_photo_url) {
    let parsedPhoto: URL;
    try {
      parsedPhoto = new URL(parsed.data.profile_photo_url);
    } catch {
      return json({ error: "URL foto tidak valid." }, 422);
    }
    if (
      parsedPhoto.protocol !== "https:" ||
      !parsedPhoto.hostname.endsWith(".blob.vercel-storage.com") ||
      !parsedPhoto.pathname.startsWith(`/profiles/${user.id}/`)
    ) {
      return json({ error: "Foto profil harus berasal dari upload akun ini." }, 422);
    }
    photo = parsedPhoto.toString();
  }

  const assignments = ["full_name = ?", "email = ?", "profile_photo = ?"];
  const values: (string | number | null)[] = [parsed.data.full_name, parsed.data.email, photo];
  if (parsed.data.gender !== undefined) {
    assignments.push("gender = ?");
    values.push(parsed.data.gender || null);
  }
  if (parsed.data.birth_place !== undefined) {
    assignments.push("birth_place = ?");
    values.push(parsed.data.birth_place || null);
  }
  if (parsed.data.birth_date !== undefined) {
    assignments.push("birth_date = ?");
    values.push(parsed.data.birth_date || null);
  }
  if (parsed.data.address !== undefined) {
    assignments.push("address = ?");
    values.push(parsed.data.address || null);
  }
  if (parsed.data.phone !== undefined) {
    assignments.push("phone = ?");
    values.push(parsed.data.phone || null);
  }
  values.push(user.id);
  await execute(`UPDATE users SET ${assignments.join(", ")} WHERE id = ?`, values);
  return getProfileResponse(user.id);
}

async function getProfileResponse(userId: number) {
  const rows = await queryRows<ProfileRow[]>(
    "SELECT id, username, email, full_name, profile_photo, gender, birth_place, DATE_FORMAT(birth_date, '%Y-%m-%d') AS birth_date, address, phone FROM users WHERE id = ? LIMIT 1",
    [userId],
  );
  if (!rows[0]) return json({ error: "Profil tidak ditemukan." }, 404, { "Cache-Control": "no-store" });
  return json({ success: true, user: rows[0] }, 200, { "Cache-Control": "no-store" });
}

export async function GET(request: Request) {
  try {
    return await getProfile(request);
  } catch (error) {
    console.error("Profile load API error:", error);
    return json({ error: "Profil gagal dimuat." }, 500, { "Cache-Control": "no-store" });
  }
}

export async function PATCH(request: Request) {
  try {
    return await updateProfile(request);
  } catch (error) {
    console.error("Profile update API error:", error);
    return json({ error: "Profil gagal diperbarui." }, 500);
  }
}
