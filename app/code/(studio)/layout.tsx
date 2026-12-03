import type { ReactNode } from "react";
import { redirect } from "next/navigation";
import CodeStudioShell from "@/components/code-studio-shell";
import { getCurrentUser } from "@/lib/auth";

export default async function CodeStudioLayout({ children }: { children: ReactNode }) {
	const user = await getCurrentUser();
	if (!user) redirect("/login?next=%2Fcode");

	return <>
		<CodeStudioShell userId={user.id} />
		{children}
	</>;
}
