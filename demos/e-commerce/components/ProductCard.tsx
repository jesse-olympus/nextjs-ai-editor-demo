"use client";
interface Product {
  id: number;
  name: string;
  description: string;
  price: number;
  image: string;
}

export default function ProductCard({ product }: { product: Product }) {
  return (
    <div
      style={{
        background: "rgba(255, 255, 255, 0.4)",
        backdropFilter: "blur(20px) saturate(180%)",
        WebkitBackdropFilter: "blur(20px) saturate(180%)",
        borderRadius: 24,
        padding: 24,
        boxShadow: "0 8px 32px rgba(31, 38, 135, 0.2), inset 0 2px 4px rgba(255, 255, 255, 0.6)",
        border: "1px solid rgba(255, 255, 255, 0.4)",
        transition: "transform 0.2s, box-shadow 0.2s",
        cursor: "pointer",
        display: "flex",
        flexDirection: "column",
      }}
    >
      <h3
        style={{
          margin: "0 0 20px",
          fontSize: 18,
          fontWeight: 700,
          color: "#1a1a1a",
        }}
      >
        {product.name}
      </h3>

      <div
        style={{
          fontSize: 56,
          textAlign: "center",
          marginBottom: 20,
          background: "rgba(255, 255, 255, 0.2)",
          backdropFilter: "blur(40px) saturate(200%)",
          WebkitBackdropFilter: "blur(40px) saturate(200%)",
          border: "1px solid rgba(255, 255, 255, 0.5)",
          borderRadius: 24,
          padding: 24,
          boxShadow:
            "0 8px 32px 0 rgba(31, 38, 135, 0.2), inset 0 2px 8px 0 rgba(255, 255, 255, 0.7), 0 1px 2px 0 rgba(0, 0, 0, 0.05)",
        }}
      >
        {product.image}
      </div>

      <p
        style={{
          margin: "0 0 20px",
          fontSize: 16,
          color: "#1a1a1a",
          lineHeight: 1.6,
          borderRadius: 12,
          fontWeight: 500,
          textShadow: "0 1px 2px rgba(255, 255, 255, 0.8)",
        }}
      >
        {product.description}
      </p>

      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          marginTop: "auto",
        }}
      >
        <span
          style={{
            fontSize: 22,
            fontWeight: 800,
            color: "#667eea",
          }}
        >
          ${product.price}
        </span>

        <button
          style={{
            background: "rgba(255, 255, 255, 0.5)",
            backdropFilter: "blur(20px) saturate(180%)",
            WebkitBackdropFilter: "blur(20px) saturate(180%)",
            color: "#667eea",
            border: "1px solid rgba(255, 255, 255, 0.6)",
            padding: "12px 20px",
            borderRadius: 12,
            fontWeight: 600,
            cursor: "pointer",
            fontSize: 14,
            boxShadow: "0 4px 16px rgba(102, 126, 234, 0.2), inset 0 1px 2px rgba(255, 255, 255, 0.5)",
            transition: "all 0.2s",
          }}
          onMouseEnter={(e) => {
            e.currentTarget.style.background = "rgba(102, 126, 234, 0.15)";
            e.currentTarget.style.transform = "translateY(-1px)";
            e.currentTarget.style.boxShadow = "0 6px 20px rgba(102, 126, 234, 0.3), inset 0 1px 2px rgba(255, 255, 255, 0.5)";
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.background = "rgba(255, 255, 255, 0.5)";
            e.currentTarget.style.transform = "translateY(0)";
            e.currentTarget.style.boxShadow = "0 4px 16px rgba(102, 126, 234, 0.2), inset 0 1px 2px rgba(255, 255, 255, 0.5)";
          }}
        >
          Add to Cart
        </button>
      </div>
    </div>
  );
}
