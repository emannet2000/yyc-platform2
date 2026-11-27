const paths={
  truck:'M1 5h13v11H1z M14 9h5l4 4v3h-9 M5 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4 M18 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4',
  store:'M3 10h18 M4 10v11h16V10 M2 10l3-7h14l3 7 M9 21v-7h6v7 M3 10q3 5 6 0 3 5 6 0 3 5 6 0',
  grid:'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  box:'m12 2 10 5v10l-10 5-10-5V7z M2 7l10 5 10-5 M12 12v10',
  route:'M5 6a3 3 0 1 0 0 .1 M19 18a3 3 0 1 0 0 .1 M8 6h8a4 4 0 0 1 0 8H8a4 4 0 0 0 0 8h8',
  arrow:'M4 12h16 M14 6l6 6-6 6',
  user:'M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8 M4 22v-3a8 8 0 0 1 16 0v3',
  bell:'M5 17h14l-2-3V9a5 5 0 0 0-10 0v5z M10 21h4',
  alert:'M12 3 2 21h20z M12 10v5 M12 18v.1',
  check:'m5 12 4 4 10-10',file:'M5 2h9l5 5v15H5z M14 2v6h5',clock:'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20 M12 6v6l4 3',
  plus:'M12 4v16 M4 12h16',money:'M2 6h20v12H2z M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6 M5 9v.1 M19 15v.1',chart:'M3 3v18h18 M7 15l4-4 3 3 6-7',star:'m12 2 3 7 7 .6-5.3 4.7L18.3 22 12 18l-6.3 4 1.6-7.7L2 9.6 9 9z',calendar:'M3 5h18v16H3z M3 10h18 M8 3v4 M16 3v4',doc:'M5 2h9l5 5v15H5z M14 2v6h5 M8 13h8 M8 17h6',exit:'M9 3H3v18h6 M10 12h12 M17 7l5 5-5 5'
};
export function icon(n){return `<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[n]||paths.box}"/></svg>`}
