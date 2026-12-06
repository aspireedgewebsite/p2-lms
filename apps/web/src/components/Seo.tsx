import { Helmet } from 'react-helmet-async';

export const SITE_URL = 'https://lms.aspireedgegroup.com';
const BRAND = 'Aspireedge Learning';
const HOME_TITLE = 'Aspireedge Learning | Online Courses';
const DEFAULT_IMAGE = SITE_URL + '/og-image.jpg';

type SeoProps = {
  title?: string;
  description?: string;
  path?: string;
  image?: string;
  noindex?: boolean;
  /** Structured data rendered as a JSON-LD script. */
  jsonLd?: Record<string, unknown>;
};

// Escapes "<" so text inside the data can never close the script element.
const serializeJsonLd = (data: Record<string, unknown>) => JSON.stringify(data).replace(/</g, '\\u003c');

/**
 * Page metadata. The innermost <Seo> on a page wins, so a page's own <Seo> replaces the
 * route-level fallback rendered in App.tsx. index.html carries the same tags with
 * data-rh="true" so Helmet replaces them instead of duplicating them.
 */
export function Seo({ title, description, path = '', image = DEFAULT_IMAGE, noindex = false, jsonLd }: SeoProps) {
  const fullTitle = title ? `${title} | ${BRAND}` : HOME_TITLE;
  const url = SITE_URL + path;
  return <Helmet>
    <title>{fullTitle}</title>
    {description && <meta name="description" content={description}/>}
    <meta name="robots" content={noindex ? 'noindex, nofollow' : 'index, follow, max-image-preview:large'}/>
    {!noindex && <link rel="canonical" href={url}/>}
    <meta property="og:type" content="website"/>
    <meta property="og:site_name" content={BRAND}/>
    <meta property="og:title" content={fullTitle}/>
    {description && <meta property="og:description" content={description}/>}
    <meta property="og:url" content={url}/>
    <meta property="og:image" content={image}/>
    <meta name="twitter:card" content="summary_large_image"/>
    <meta name="twitter:title" content={fullTitle}/>
    {description && <meta name="twitter:description" content={description}/>}
    <meta name="twitter:image" content={image}/>
    {jsonLd && <script type="application/ld+json">{serializeJsonLd(jsonLd)}</script>}
  </Helmet>;
}
