import type { ReactNode } from "react";
import CodeStudioShell from "@/components/code-studio-shell";

export default function CodeStudioLayout({ children }: { children: ReactNode }) {
	return <>
		<CodeStudioShell />
		{children}
	</>;
}
