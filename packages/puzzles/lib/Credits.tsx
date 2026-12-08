import type { CreditItem } from './credit-items';
import styles from './Credits.module.css';

/** Only http(s) links are ever rendered as links. */
function safeUrl(url: string | undefined): string | undefined {
  return url && /^https:\/\//.test(url) ? url : undefined;
}

/**
 * Who made the photos, map data and sounds used this round, with their licenses. Shown on the
 * reveal screen of any puzzle that uses openly licensed content; it should read as a proper
 * thank-you, not fine print.
 */
export function Credits({ items, title = 'Credits' }: { items: CreditItem[]; title?: string }) {
  if (items.length === 0) return null;
  const photos = items.filter((i) => i.kind === 'photo');
  const others = items.filter((i) => i.kind !== 'photo');
  return (
    <section className={styles.credits} aria-label={title}>
      <h3>{title}</h3>
      {photos.length > 0 && (
        <ul className={styles.photos}>
          {photos.map((photo) => (
            <li key={photo.pageUrl}>
              <a href={safeUrl(photo.pageUrl)} target="_blank" rel="noreferrer noopener">
                <img src={safeUrl(photo.thumbUrl)} alt="" loading="lazy" />
              </a>
              <span>
                {photo.artist || 'Unknown author'} ·{' '}
                {safeUrl(photo.licenseUrl) ? (
                  <a href={safeUrl(photo.licenseUrl)} target="_blank" rel="noreferrer noopener">
                    {photo.license}
                  </a>
                ) : (
                  photo.license
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
      {others.length > 0 && (
        <ul className={styles.lines}>
          {others.map((item, i) => (
            <li key={i}>
              {item.kind === 'map' && (
                <>
                  Map data ©{' '}
                  <a
                    href="https://www.openstreetmap.org/copyright"
                    target="_blank"
                    rel="noreferrer noopener"
                  >
                    OpenStreetMap contributors
                  </a>
                </>
              )}
              {item.kind === 'sound' && (
                <>
                  {item.name}: {item.author} ·{' '}
                  {safeUrl(item.sourceUrl) ? (
                    <a href={safeUrl(item.sourceUrl)} target="_blank" rel="noreferrer noopener">
                      {item.license}
                    </a>
                  ) : (
                    item.license
                  )}
                </>
              )}
              {item.kind === 'data' && (
                <>
                  {item.name} ·{' '}
                  <a href={safeUrl(item.url)} target="_blank" rel="noreferrer noopener">
                    {item.license}
                  </a>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
