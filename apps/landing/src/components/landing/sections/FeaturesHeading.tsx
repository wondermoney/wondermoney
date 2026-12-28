/** The features heading of a product page and its introduction, with the same space around it on every page. */
export default function FeaturesHeading({ title, intro }: { title: string; intro: string }) {
  return (
    <div className="mx-auto mb-12 max-w-2xl text-center">
      <h2 className="text-3xl font-semibold tracking-tight text-foreground">{title}</h2>
      <p className="mt-5 text-base leading-7 text-ink-2">{intro}</p>
    </div>
  );
}
