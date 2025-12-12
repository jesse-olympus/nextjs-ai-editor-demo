import type { Metadata } from "next";
import { AIEditorProvider } from "@your-scope/nextjs-ai-editor/client";

export const metadata: Metadata = {
  title: "Blog Demo | AI Editor",
  description: "Blog layout demo with AI-powered component editing",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body style={{ margin: 0, padding: 0, fontFamily: "system-ui, sans-serif", background: "#f5f5f5" }}>
        <AIEditorProvider theme="light">
          {children}
        </AIEditorProvider>
      </body>
    </html>
  );
}
