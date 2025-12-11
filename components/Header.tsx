export default function Header() {
  return (
    <header style={{
      background: "linear-gradient(135deg, #667eea 0%, #764ba2 100%)",
      padding: "20px 40px",
      color: "white",
      boxShadow: "0 4px 20px rgba(102, 126, 234, 0.3)",
    }}>
      <div style={{
        maxWidth: 1200,
        margin: "0 auto",
        display: "flex",
        justifyContent: "space-between",
        alignItems: "center",
      }}>
        <div style={{ fontSize: 26, fontWeight: 800, display: "flex", alignItems: "center", gap: 10 }}>
          <span>✨</span>
          <span>TechStore</span>
        </div>

        <nav style={{ display: "flex", gap: 32 }}>
          <a href="#" style={{ color: "white", textDecoration: "none", fontWeight: 500, opacity: 0.9 }}>Products</a>
          <a href="#" style={{ color: "white", textDecoration: "none", fontWeight: 500, opacity: 0.9 }}>About</a>
          <a href="#" style={{ color: "white", textDecoration: "none", fontWeight: 500, opacity: 0.9 }}>Contact</a>
        </nav>

        <button style={{
          background: "white",
          color: "#667eea",
          border: "none",
          padding: "12px 24px",
          borderRadius: 10,
          fontWeight: 700,
          cursor: "pointer",
          fontSize: 14,
        }}>
          Sign In
        </button>
      </div>
    </header>
  );
}
