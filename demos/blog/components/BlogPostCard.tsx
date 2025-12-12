"use client";

export function BlogPostCard({
  title,
  excerpt,
  author,
  date,
  readTime,
}: {
  title: string;
  excerpt: string;
  author: string;
  date: string;
  readTime: string;
}) {
  return (
    <article
      style={{
        background: "white",
        padding: 24,
        borderRadius: 12,
        boxShadow: "0 1px 3px rgba(0,0,0,0.1)",
        transition: "transform 0.2s, box-shadow 0.2s",
        cursor: "pointer",
      }}
      onMouseEnter={(e) => {
        e.currentTarget.style.transform = "translateY(-2px)";
        e.currentTarget.style.boxShadow = "0 4px 12px rgba(0,0,0,0.15)";
      }}
      onMouseLeave={(e) => {
        e.currentTarget.style.transform = "translateY(0)";
        e.currentTarget.style.boxShadow = "0 1px 3px rgba(0,0,0,0.1)";
      }}
    >
      <h2 style={{ fontSize: 24, marginBottom: 12, color: "#111" }}>{title}</h2>
      <p style={{ color: "#666", lineHeight: 1.6, marginBottom: 16 }}>
        {excerpt}
      </p>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 16,
          fontSize: 14,
          color: "#888",
        }}
      >
        <span>{author}</span>
        <span>•</span>
        <span>{date}</span>
        <span>•</span>
        <span>{readTime}</span>
      </div>
    </article>
  );
}
