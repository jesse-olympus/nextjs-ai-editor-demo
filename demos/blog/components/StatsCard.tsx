export function StatsCard({
  title,
  value,
  trend,
}: {
  title: string;
  value: string;
  trend: string;
}) {
  const isPositive = trend.startsWith("+");

  return (
    <div
      style={{
        background: "white",
        padding: 24,
        borderRadius: 12,
        boxShadow: "0 1px 3px rgba(0,0,0,0.1)",
      }}
    >
      <div style={{ fontSize: 14, color: "#888", marginBottom: 8 }}>
        {title}
      </div>
      <div style={{ fontSize: 32, fontWeight: "bold", color: "#111", marginBottom: 8 }}>
        {value}
      </div>
      <div
        style={{
          fontSize: 14,
          fontWeight: 600,
          color: isPositive ? "#10b981" : "#ef4444",
        }}
      >
        {trend}
      </div>
    </div>
  );
}
