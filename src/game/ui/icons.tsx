import type { Item } from '../sim/types';
const P = { width: 44, height: 44, viewBox: '0 0 44 44', 'aria-hidden': true } as const;
export function ItemIcon({ item }: { item: Item }) {
  if (item === 'jet') return <svg {...P}><path d='M8 17h22v11a8 8 0 0 1-8 8h-6a8 8 0 0 1-8-8z' fill='#f13949' /><path d='M30 20h3a5 5 0 0 1 0 10h-3' fill='none' stroke='#f13949' strokeWidth='3.4' /><path d='M19 3c5 5 1 7 4 11H14c-3-4 4-5 5-11z' fill='#ffbe05' /><ellipse cx='19' cy='17' rx='11' ry='2.6' fill='#43243a' /></svg>;
  if (item === 'butter') return <svg {...P}><ellipse cx='22' cy='33' rx='19' ry='6' fill='#ffe58a' /><path d='M9 20l14-7 13 6v9l-14 7-13-6z' fill='#ffbe05' /><path d='M9 20l13 6 14-7-13-6z' fill='#ffdc5c' /></svg>;
  if (item === 'shield') return <svg {...P}><circle cx='22' cy='22' r='18' fill='#ff8a05' /><circle cx='22' cy='22' r='15' fill='#fff2d8' />{[0, 60, 120, 180, 240, 300].map((a) => <path key={a} d='M22 20.5l-5.6-10a12.6 12.6 0 0 1 11.2 0z' fill='#ffab32' transform={`rotate(${a} 22 22)`} />)}</svg>;
  if (item === 'berry') return <svg {...P}><circle cx='22' cy='24' r='16' fill='#4a5fe0' /><path d='M22 8l3.6 5.4 6.2-1-3 5.6 2 5-6-1.6L22 26l-2.8-4.6-6 1.6 2-5-3-5.6 6.200 1z' fill='#26337f' /><ellipse cx='14' cy='27' rx='3' ry='5' fill='#8c9bff' transform='rotate(24 14 27)' /></svg>;
  if (item === 'whisk') return <svg {...P} fill='none' stroke='#cfd6e4' strokeWidth='2.6'><path d='M27 17L38 6' stroke='#f13949' strokeWidth='6' strokeLinecap='round' /><path d='M27 17C12 12 2 28 7 37c9 5 25-5 20-20z' /><path d='M27 17C18 18 8 28 7 37c9-1 19-11 20-20z' /><path d='M27 17L7 37' /></svg>;
  return <svg {...P}><path d='M8 8h9v14a5 5 0 0 0 10 0V8h9v14a14 14 0 0 1-28 0z' fill='#f13949' /><path d='M8 8h9v6H8zM27 8h9v6h-9z' fill='#fff' /></svg>;
}
