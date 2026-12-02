import "./lobby-brand.css";

export function LobbyBrand({ stacked = false }: { stacked?: boolean }) {
  return (
    <div className={`lobby-mark${stacked ? " lobby-mark-stacked" : ""}`}>
      <img className="lobby-mark-image" src="/brand/ya-v-dele.png" alt="Я В ДЕЛЕ" width={689} height={179} />
    </div>
  );
}
