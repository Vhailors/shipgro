// The neutral preview name stays until the product name is cleared for launch.
export const displayName = () =>
  process.env.PREVIEW_DISPLAY_NAME || "Product atlas";

// The public repository's address, set by each deployment so a changed copy links its own source as the AGPL asks.
// Only an https address is linked.
export const sourceUrl = () => {
  const url = process.env.SOURCE_URL;
  return url && URL.canParse(url) && new URL(url).protocol === "https:" ? new URL(url).href : null;
};

export function Brand() {
  return (
    <a className="brand" href="/">
      <span className="mark" aria-hidden="true">
        <i className="m-build" />
        <i className="m-tend" />
        <i className="m-grow" />
      </span>
      <b className="h">{displayName()}</b>
    </a>
  );
}
