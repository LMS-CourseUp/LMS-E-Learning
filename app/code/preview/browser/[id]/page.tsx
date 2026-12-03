import { notFound } from "next/navigation";
import CodeBrowserPreview from "@/components/code-browser-preview";

export const dynamic = "force-dynamic";

export default async function BrowserPreviewPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) notFound();
  return <CodeBrowserPreview previewId={id} />;
}
