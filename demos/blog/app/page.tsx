import { BlogPostCard } from "../components/BlogPostCard";
import { StatsCard } from "../components/StatsCard";

export default function Page() {
  return (
    <div style={{ maxWidth: 1200, margin: "0 auto", padding: 40 }}>
      <h1 style={{ fontSize: 36, marginBottom: 8, color: "#111" }}>
        Blog Demo
      </h1>
      <p style={{ color: "#666", marginBottom: 40 }}>
        A simple blog layout. Press Ctrl+Shift+E (or Cmd+Shift+E) to enable AI editing mode.
      </p>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 20, marginBottom: 40 }}>
        <StatsCard title="Total Views" value="12,543" trend="+12%" />
        <StatsCard title="Active Users" value="1,234" trend="+5%" />
        <StatsCard title="Revenue" value="$45,678" trend="+23%" />
      </div>

      <div style={{ display: "grid", gap: 24 }}>
        <BlogPostCard
          title="Getting Started with Next.js 15"
          excerpt="Learn how to build modern web applications with the latest version of Next.js. Explore new features like Server Actions and improved caching."
          author="Jane Doe"
          date="Dec 11, 2025"
          readTime="5 min read"
        />
        <BlogPostCard
          title="The Future of Web Development"
          excerpt="Exploring upcoming trends in web development, from AI-powered tools to edge computing and beyond."
          author="John Smith"
          date="Dec 10, 2025"
          readTime="8 min read"
        />
        <BlogPostCard
          title="Building Scalable React Applications"
          excerpt="Best practices for structuring large React applications, including component architecture and state management strategies."
          author="Alice Johnson"
          date="Dec 9, 2025"
          readTime="12 min read"
        />
      </div>
    </div>
  );
}
