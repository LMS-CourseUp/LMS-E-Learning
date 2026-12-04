import { getRequestUser } from "@/lib/auth";
import { hasTeachingAdminAccess } from "@/lib/admin-roles";
import type { RowDataPacket } from "mysql2/promise";
import { execute, queryRows } from "@/lib/db";
import { json, parseId, readJson, safeString } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function roleGuard(request: Request) {
  const user = await getRequestUser(request);
  if (!user) return { response: json({ error: "Silakan masuk terlebih dahulu." }, 401) };
  if (!hasTeachingAdminAccess(user.role)) return { response: json({ error: "Akses tidak diizinkan." }, 403) };
  return { user };
}

export async function GET(request: Request) {
  try {
    const guard = await roleGuard(request);
    if (guard.response) return guard.response;
    const categoryId = parseId(new URL(request.url).searchParams.get("category_id") ?? "");
    if (!categoryId) return json({ error: "Quiz tidak valid." }, 422);
    const questions = await queryRows<RowDataPacket[]>(
      "SELECT id, category_id, question_type, question, option_a, option_b, option_c, option_d, answer_index, explanation FROM quiz_questions WHERE category_id = ? ORDER BY id",
      [categoryId],
    );
    return json({ questions });
  } catch (error) {
    console.error("Admin questions list error:", error);
    return json({ error: "Permintaan gagal diproses." }, 500);
  }
}

export async function POST(request: Request) {
  try {
    const guard = await roleGuard(request);
    if (guard.response) return guard.response;

    const body = await readJson(request);
    const categoryId = parseId(String(body?.category_id ?? ""));
    const question = safeString(body?.question, 10_000);
    const rawQuestionType = String(body?.question_type ?? "pilihan").toLowerCase();
    const questionType = rawQuestionType === "essay" || rawQuestionType === "esai" ? "essay" : "pilihan";
    const options = ["option_a", "option_b", "option_c", "option_d"].map((field) => safeString(body?.[field], 255));
    const answerIndex = Number(body?.answer_index);
    if (!categoryId || !question) {
      return json({ error: "Lengkapi kategori dan pertanyaan." }, 422);
    }
    if (questionType === "pilihan" && (!options.some((option) => !option) || !Number.isInteger(answerIndex) || answerIndex < 0 || answerIndex > 3)) {
      return json({ error: "Untuk soal pilihan, lengkapi empat opsi dan jawaban benar." }, 422);
    }

    const result = await execute(
      "INSERT INTO quiz_questions (category_id, question_type, question, option_a, option_b, option_c, option_d, answer_index, explanation) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      [categoryId, questionType, question, questionType === "essay" ? null : options[0], questionType === "essay" ? null : options[1], questionType === "essay" ? null : options[2], questionType === "essay" ? null : options[3], questionType === "essay" ? null : answerIndex, safeString(body?.explanation, 10_000)],
    );

    return json({ success: true, id: result.insertId }, 201);
  } catch (error) {
    console.error("Admin question create error:", error);
    return json({ error: "Permintaan gagal diproses." }, 500);
  }
}