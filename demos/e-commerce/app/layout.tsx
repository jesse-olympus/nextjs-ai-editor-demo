import type { Metadata } from "next";
import { AIEditorProvider } from "@your-scope/nextjs-ai-editor/client";

export const metadata: Metadata = {
  title: "E-Commerce Demo | AI Editor",
  description: "E-commerce demo with AI-powered component editing",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" style={{ margin: 0, padding: 0 }}>
      <body style={{ margin: 0, padding: 0, fontFamily: "system-ui, -apple-system, sans-serif" }}>
        <AIEditorProvider theme="dark">
          {children}
        </AIEditorProvider>
      </body>
    </html>
  );
}
