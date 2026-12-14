const paths = {
  assistant:'M4 5h16v12H9l-5 4z M8 9h8 M8 13h5',
  workbench:'M3 4h18v16H3z M3 9h18 M9 9v11',
  studio:'M3 4h18v16H3z M3 16l5-5 4 4 3-3 6 6 M16 8h.1',
  folder:'M3 19V5h7l2 3h9v11z M3 11h18',
  layout:'M3 7h5m4 0h9 M3 17h10m4 0h4 M8 5h4v4H8z M13 15h4v4h-4z',
  panel:'M3 4h18v16H3z M15 4v16',
  menu:'M4 6h16M4 12h16M4 18h16',
  plus:'M5 12h14 M12 5v14',
  send:'M4 12h16m-7-7 7 7-7 7',
  check:'M4 12l5 5L20 6',
  close:'M6 6l12 12 M6 18 18 6',
  play:'M7 4v16l12-8z',
  stop:'M5 5h14v14H5z',
  clock:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0 M12 7v5l3 2',
  history:'M3 11a9 9 0 1 1 2 7 M3 5v6h6 M12 7v5l3 2',
  spinner:'M12 3a9 9 0 1 1-9 9',
  alert:'M12 3 2 20h20z M12 9v4m0 3v.1',
  diff:'M3 7h7 M14 17h7 M17.5 13.5v7 M14 3l-4 18',
  file:'M5 3h9l5 5v13H5z M14 3v6h5 M9 13h6 M9 17h4',
  search:'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0 M15 15l6 6',
  sun:'M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0 M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1',
  moon:'M21 14A9 9 0 0 1 10 3a9 9 0 1 0 11 11Z',
}
export type SymbolName = keyof typeof paths
export function Icon({ name }: { name: SymbolName }) {
  return <svg className={'icon ' + name} viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none"
    stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]} /></svg>
}
