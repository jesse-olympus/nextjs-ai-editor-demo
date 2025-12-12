import Header from "@/components/Header";
import ProductCard from "@/components/ProductCard";

const products = [
  {
    id: 1,
    name: "Wireless Headphones",
    description: "Premium noise-cancelling with 30hr battery",
    price: 299,
    image: "🎧",
  },
  {
    id: 2,
    name: "Smart Watch",
    description: "Track fitness and stay connected",
    price: 399,
    image: "⌚",
  },
  {
    id: 3,
    name: "Portable Speaker",
    description: "Waterproof bluetooth with deep bass",
    price: 149,
    image: "🔊",
  },
  {
    id: 4,
    name: "Laptop Stand",
    description: "Ergonomic aluminum for better posture",
    price: 79,
    image: "💻",
  },
  {
    id: 1,
    name: "Wireless Headphones",
    description: "Premium noise-cancelling with 30hr battery",
    price: 299,
    image: "🎧",
  },
  {
    id: 2,
    name: "Smart Watch",
    description: "Track fitness and stay connected",
    price: 399,
    image: "⌚",
  },
  {
    id: 3,
    name: "Portable Speaker",
    description: "Waterproof bluetooth with deep bass",
    price: 149,
    image: "🔊",
  },
  {
    id: 4,
    name: "Laptop Stand",
    description: "Ergonomic aluminum for better posture",
    price: 79,
    image: "💻",
  },
  {
    id: 1,
    name: "Wireless Headphones",
    description: "Premium noise-cancelling with 30hr battery",
    price: 299,
    image: "🎧",
  },
  {
    id: 2,
    name: "Smart Watch",
    description: "Track fitness and stay connected",
    price: 399,
    image: "⌚",
  },
  {
    id: 3,
    name: "Portable Speaker",
    description: "Waterproof bluetooth with deep bass",
    price: 149,
    image: "🔊",
  },
  {
    id: 4,
    name: "Laptop Stand",
    description: "Ergonomic aluminum for better posture",
    price: 79,
    image: "💻",
  },
  {
    id: 1,
    name: "Wireless Headphones",
    description: "Premium noise-cancelling with 30hr battery",
    price: 299,
    image: "🎧",
  },
  {
    id: 2,
    name: "Smart Watch",
    description: "Track fitness and stay connected",
    price: 399,
    image: "⌚",
  },
  {
    id: 3,
    name: "Portable Speaker",
    description: "Waterproof bluetooth with deep bass",
    price: 149,
    image: "🔊",
  },
  {
    id: 4,
    name: "Laptop Stand",
    description: "Ergonomic aluminum for better posture",
    price: 79,
    image: "💻",
  },
];

export default function Home() {
  return (
    <main
      style={{
        background: "linear-gradient(to bottom, #c084fc, #a78bfa)",
        minHeight: "100vh",
        padding: "20px",
      }}
    >
      <Header />
      <div style={{ maxWidth: 1200, margin: "0 auto", padding: "40px 20px" }}>
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fill, minmax(280px, 1fr))",
            gap: 24,
          }}
        >
          {products.map((product) => (
            <ProductCard key={product.id} product={product} />
          ))}
        </div>

        <InfoBox />
      </div>
    </main>
  );
}

function InfoBox() {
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
