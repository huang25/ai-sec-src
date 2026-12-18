<script>
const paths = {
  medicine: 'M8 3h8v4H8z M6 7h12v14H6z M12 11v6 M9 14h6',
  compare: 'M4 3h6v18H4z M14 3h6v18h-6z M7 7h.01 M17 7h.01 M7 11h.01 M17 11h.01',
  link: 'M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-2 2 M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l2-2',
  graduation: 'm2 9 10-5 10 5-10 5z M6 11v6c4 3 8 3 12 0v-6 M22 9v7',
  video: 'M3 5h13v14H3z m13 5 6-4v12l-6-4',
  headphones: 'M4 14v-3a8 8 0 0 1 16 0v3 M4 12H2v8h5v-8z M20 12h2v8h-5v-8z',
  play: 'm9 5 11 7-11 7z',
  edit: 'm16 3 5 5-12 12-6 1 1-6z M13 6l5 5',
  enterprise: 'M4 21V5l8-3v19 M12 8h8v13 M2 21h20 M7 7h2 M7 11h2 M7 15h2 M15 12h2 M15 16h2 M7 19v2',
  grid: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  cube: 'm12 3 9 5v8l-9 5-9-5V8z M3 8l9 5 9-5 M12 13v8',
  shield: 'M12 3 3 6v6c0 5 9 9 9 9s9-4 9-9V6z m-4 9 3 3 5-6',
  folder: 'M3 6h7l2 2h9v12H3z',
  key: 'M14 14a6 6 0 1 0-4-4L3 17v4h4v-3h3z',
  chart: 'M3 3v18h18 M7 16v-5 M12 16V6 M17 16V9',
  users: 'M16 21v-3a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v3 M9 10a4 4 0 1 0 0-8 4 4 0 0 0 0 8 M17 3a4 4 0 0 1 0 8 M22 21v-3a4 4 0 0 0-4-4',
  settings: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8 M9 3h6l1 3 3 1 2 5-2 5-3 1-1 3H9l-1-3-3-1-2-5 2-5 3-1z',
  search: 'm21 21-6-6 M10 3a7 7 0 1 0 0 14 7 7 0 0 0 0-14',
  chevron: 'm9 5 7 7-7 7',
  chevronLeft: 'm15 5-7 7 7 7',
  expand: 'M4 9V4h5 M20 15v5h-5 M20 9V4h-5 M4 15v5h5',
  shrink: 'M9 4v5H4 M15 20v-5h5 M15 4v5h5 M9 20v-5H4',
  down: 'm6 9 6 6 6-6',
  plus: 'M12 5v14 M5 12h14',
  minus: 'M5 12h14',
  rotate: 'M20 12a8 8 0 1 1-2.4-5.7 M20 3v5h-5',
  bell: 'M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9 M10 21h4',
  help: 'M9 9a3 3 0 1 1 4 3v2 M12 17v1 M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20',
  arrow: 'M5 12h14 m-5-5 5 5-5 5',
  upload: 'M12 16V3 m-5 5 5-5 5 5 M4 16v5h16v-5',
  download: 'M12 3v13 m-5-5 5 5 5-5 M4 17v4h16v-4',
  refresh: 'M20 7a9 9 0 1 0 1 9 M20 2v6h-6',
  check: 'm5 12 4 4L19 6',
  close: 'm6 6 12 12 M6 18 18 6',
  copy: 'M8 8h12v13H8z M4 16V3h12',
  file: 'M5 2h9l5 5v15H5z M14 2v6h5 M8 13h8 M8 17h6',
  eye: 'M2 12s3-7 10-7 10 7 10 7-3 7-10 7S2 12 2 12 M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6',
  lock: 'M5 10h14v11H5z M8 10V6a4 4 0 0 1 8 0v4 M12 14v3',
  logout: 'M9 3H3v18h6 M9 12h12 m-5-5 5 5-5 5',
  menu: 'M3 6h18 M3 12h18 M3 18h18',
  code: 'm8 6-6 6 6 6 m8-12 6 6-6 6 M14 3l-4 18',
  trash: 'M3 6h18 M9 6V3h6v3 M5 6l1 15h12l1-15 M10 10v7 M14 10v7',
  more: 'M5 12h.01 M12 12h.01 M19 12h.01',
  time: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20 M12 6v6l4 2',
  spark: 'm12 2 2.5 7.5L22 12l-7.5 2.5L12 22l-2.5-7.5L2 12l7.5-2.5z',
  activity: 'M2 12h4l3-8 6 16 3-8h4',
  external: 'M14 3h7v7 M21 3 11 13 M10 3H3v18h18v-7',
}
export default {
  props: ['name'],
  computed: {
    path() {
      return paths[this.name] || paths.cube
    },
  },
}
</script>

<template>
  <svg
    class="icon"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="1.6"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <path :d="path" />
  </svg>
</template>
