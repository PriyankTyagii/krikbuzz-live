// Every list in the app starts short and grows when asked.
export function SeeMore({
  total,
  shown,
  page,
  onChange,
}: {
  total: number;
  shown: number;
  page: number;
  onChange(next: number): void;
}) {
  if (total <= page) return null;
  return (
    <div className="see-more">
      {shown < total && (
        <button type="button" className="button button-plain" onClick={() => onChange(shown + page)}>
          See more
        </button>
      )}
      {shown > page && (
        <button type="button" className="button button-plain" onClick={() => onChange(page)}>
          See less
        </button>
      )}
    </div>
  );
}
