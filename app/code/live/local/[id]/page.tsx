import { redirect } from "next/navigation";

export default function LegacyLocalPreviewPage() {
  redirect("/code");
}