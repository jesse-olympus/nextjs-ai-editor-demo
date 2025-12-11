import type { Metadata } from "next";
import { AIEditorProvider } from "@/lib/ai-editor-provider";

export const metadata: Metadata = {
  title: "AI Editor Demo",
  description: "Edit Next.js components with AI - no Babel required!",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body style={{ margin: 0, fontFamily: "system-ui, -apple-system, sans-serif" }}>
        <AIEditorProvider theme="dark">
          {children}
        </AIEditorProvider>
      </body>
    </html>
  );
}
