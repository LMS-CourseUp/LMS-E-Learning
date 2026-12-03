"use client";

import dynamic from "next/dynamic";

const CodeStudio = dynamic(() => import("@/components/code-studio"), { ssr: false });

export default function CodeStudioShell({ userId }: { userId: number }) {
  return <CodeStudio key={userId} userId={userId} />;
}
