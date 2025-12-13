// Server Component - no "use client" directive
export default function InfoBox() {
  return (
    <div
      style={{
        marginTop: 60,
        padding: 30,
        background: "linear-gradient(135deg, #667eea22, #764ba222)",
        borderRadius: 16,
        textAlign: "center",
        border: "1px solid #667eea33",
      }}
    >
      <h2 style={{ margin: "0 0 12px", color: "#333", fontSize: 24 }}>
        ✨ AI Editor Demo
      </h2>
      <p style={{ margin: "0 0 16px", color: "#666", fontSize: 16 }}>
        Press{" "}
        <kbd
          style={{
            background: "#e9ecef",
            padding: "4px 10px",
            borderRadius: 6,
            fontFamily: "monospace",
            fontWeight: 600,
            border: "1px solid #ddd",
          }}
        >
          Ctrl+Shift+E
        </kbd>{" "}
        to enable editor mode
      </p>
      <p style={{ margin: 0, color: "#888", fontSize: 14 }}>
        Then hover over any component and click to edit it with AI
      </p>
    </div>
  );
}
