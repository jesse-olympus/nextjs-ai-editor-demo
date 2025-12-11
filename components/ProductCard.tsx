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
        background: "white",
        borderRadius: 16,
        padding: 24,
        boxShadow: "0 4px 20px rgba(0,0,0,0.08)",
        transition: "transform 0.2s, box-shadow 0.2s",
        cursor: "pointer",
      }}
    >
      <div
        style={{
          fontSize: 56,
          textAlign: "center",
          marginBottom: 20,
          background: "linear-gradient(135deg, #f8f9fa, #e9ecef)",
          borderRadius: 12,
          padding: 24,
        }}
      >
        {product.image}
      </div>

      <h3
        style={{
          margin: "0 0 8px",
          fontSize: 18,
          fontWeight: 700,
          color: "#1a1a1a",
        }}
      >
        {product.name}
      </h3>

      <p
        style={{
          margin: "0 0 20px",
          fontSize: 14,
          color: "#666",
          lineHeight: 1.6,
        }}
      >
        {product.description}
      </p>

      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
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
            background: "linear-gradient(135deg, #667eea, #764ba2)",
            color: "white",
            border: "none",
            padding: "12px 20px",
            borderRadius: 10,
            fontWeight: 600,
            cursor: "pointer",
            fontSize: 14,
          }}
        >
          Add to Cart
        </button>
      </div>
    </div>
  );
}
