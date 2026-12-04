function apiNotFound() {
  return Response.json(
    { error: "Not Found" },
    { status: 404, headers: { "Cache-Control": "no-store" } },
  );
}

export const GET = apiNotFound;
export const HEAD = apiNotFound;
export const POST = apiNotFound;
export const PUT = apiNotFound;
export const PATCH = apiNotFound;
export const DELETE = apiNotFound;
export const OPTIONS = apiNotFound;
