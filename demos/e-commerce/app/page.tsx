import Header from "@/components/Header";
import ProductCard from "@/components/ProductCard";
import InfoBox from "@/components/InfoBox";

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
        background: "linear-gradient(to bottom, #e9d5ff, #ddd6fe)",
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
