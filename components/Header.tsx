export default function Header() {
  return (
    <header style={{
          background: "rgba(255, 255, 255, 0.95)",
          backdropFilter: "blur(10px)",
          WebkitBackdropFilter: "blur(10px)",
          padding: "20px 40px",
          color: "#333",
          boxShadow: "0 8px 32px 0 rgba(0, 0, 0, 0.1)",
          border: "1px solid rgba(0, 0, 0, 0.1)",
          borderTop: "none",
          borderRadius: 50,
          maxWidth: 1200,
          margin: "0 auto",
          position: "sticky",
          top: 0,
          zIndex: 1000,
        }}>
          <div style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
          }}>
            <div style={{ fontSize: 26, fontWeight: 800, display: "flex", alignItems: "center", gap: 10 }}>
              <span>✨</span>
              <span>TechStore</span>
            </div>

            <nav style={{ display: "flex", gap: 32 }}>
              <a href="#" style={{ color: "#333", textDecoration: "none", fontWeight: 500, opacity: 0.9 }}>Products</a>
              <a href="#" style={{ color: "#333", textDecoration: "none", fontWeight: 500, opacity: 0.9 }}>About</a>
              <a href="#" style={{ color: "#333", textDecoration: "none", fontWeight: 500, opacity: 0.9 }}>Contact</a>
            </nav>

            <button style={{
              background: "rgba(0, 0, 0, 0.1)",
              backdropFilter: "blur(10px)",
              WebkitBackdropFilter: "blur(10px)",
              color: "#333",
              border: "1px solid rgba(0, 0, 0, 0.2)",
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
