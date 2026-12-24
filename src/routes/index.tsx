import { createFileRoute } from '@tanstack/react-router';
import { site, siteUrl } from '~/lib/site';
import { seo } from '~/utils/seo';

// A placeholder: the agent replaces this page with the app it builds.
const homePageTitle = 'Your app will appear here';

const footerLinks = [
  { label: 'Layerwise', href: 'https://layerwise.app' },
  { label: 'Docs', href: 'https://layerwise.app/docs' },
  { label: 'Templates', href: 'https://layerwise.app/templates' },
  { label: 'Pricing', href: 'https://layerwise.app/pricing' },
  { label: 'Blog', href: 'https://layerwise.app/blog' }
];

export const Route = createFileRoute('/')({
  head: () =>
    seo({
      title: homePageTitle,
      description: site.description,
      path: '/',
      jsonLd: {
        '@context': 'https://schema.org',
        '@type': 'WebSite',
        name: site.name,
        url: siteUrl('/')
      }
    }),
  component: Home
});

function Home() {
  return (
    <div className='flex min-h-[100dvh] flex-col bg-background'>
      <main className='flex flex-1 flex-col items-center justify-center px-6 py-16 text-center sm:px-8'>
        <h1 className='max-w-3xl text-balance text-4xl font-bold tracking-tight text-foreground sm:text-5xl md:text-6xl'>
          {homePageTitle}
        </h1>
      </main>

      <footer className='w-full border-t'>
        <nav className='container mx-auto flex flex-wrap items-center justify-center gap-x-6 gap-y-3 px-6 py-6 text-sm'>
          {footerLinks.map((link) => (
            <a
              key={link.href}
              href={link.href}
              target='_blank'
              rel='noopener noreferrer'
              className='text-muted-foreground transition-colors hover:text-foreground'
            >
              {link.label}
            </a>
          ))}
        </nav>
      </footer>
    </div>
  );
}
