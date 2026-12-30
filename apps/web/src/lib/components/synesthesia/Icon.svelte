<script lang="ts">
  const paths = {
    play:'M7 4 20 12 7 20Z',
    pause:'M8 5V19M16 5V19',
    close:'M6 6 18 18M18 6 6 18',
    down:'M6 9 12 15 18 9',
    left:'M15 5 8 12 15 19',
    right:'M9 5 16 12 9 19',
    tune:'M4 7H9M13 7H20M4 17H13M17 17H20M9 4V10M15 14V20',
    wave:'M2 12H5L8 4 12 20 16 7 19 12H22',
    widen:'M4 9V4H9M15 4H20V9M4 15V20H9M15 20H20V15',
    narrow:'M9 4V9H4M20 9H15V4M4 15H9V20M15 20V15H20',
    details:'M4 20H20M5 16V10M10 16V4M15 16V8M20 16V13',
    download:'M12 3V15M7 10 12 15 17 10M4 15V20H20V15',
    rewind:'M4 9A8 8 0 1 1 5 17M4 4V10H10',
    search:'M17 17 21 21M18 10.5A7.5 7.5 0 1 1 3 10.5A7.5 7.5 0 1 1 18 10.5Z',
    linked:'M10 5H5V19H19V14M14 4H20V10M20 4 10 14',
    colour:'M2 10Q7 4 12 10T22 10M2 15Q7 9 12 15T22 15M2 20Q7 14 12 20T22 20',
    live:'M12 3V21M7 8V16M17 6V18M2 10V14M22 9V15'
  };
  let { name, size=18 }:{name:keyof typeof paths;size?:number}=$props();
</script>

<svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill={name==='play'?'currentColor':'none'} stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d={paths[name]}/></svg>
