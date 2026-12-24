import { createFileRoute } from '@tanstack/react-router';
import { useEffect, useState, type ComponentType } from 'react';
import { site, siteUrl } from '~/lib/site';
import { seo } from '~/utils/seo';
import '~/styles/game.css';

export const Route = createFileRoute('/')({
  head: () => {
    const s = seo({ title: 'Pocket Rush: kart racing on the kitchen table', description: site.description, path: '/', jsonLd: { '@context': 'https://schema.org', '@type': 'VideoGame', name: site.name, url: siteUrl('/'), description: site.description, genre: 'Racing', gamePlatform: 'Web browser' } });
    return { ...s, meta: [...s.meta, { name: 'viewport', content: 'width=device-width, initial-scale=1, viewport-fit=cover' }, { name: 'theme-color', content: '#29223a' }] };
  },
  component: Home
});
function Home() {
  // Three.js, Rapier and WebRTC only exist in the browser, so the game loads after hydration.
  const [App, setApp] = useState<ComponentType | null>(null);
  useEffect(() => { if (!import.meta.env.SSR) void import('~/game/ui/App').then((m) => setApp(() => m.App)); }, []);
  return App ? <App /> : <main className='pr-root'><div className='pr-loading'><h1 className='pr-logo'>Pocket <span>Rush</span></h1><div className='pr-bar'><i style={{ transform: 'scaleX(0.02)' }} /></div></div></main>;
}

