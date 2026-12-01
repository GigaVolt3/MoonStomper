# MEMORY WATERFALL (measured, MEM_PROFILE progressive boot)

| Stage | RSS at ~T+30s | Delta |
|---|---:|---:|
| bare Node runtime | 46 MB | — |
| + SQLite / DB restore | 51 MB | +5 MB |
| + Express dashboard | 101 MB | +50 MB |

Generated: 2026-10-19T08:03:08.793Z — wait per mode 30s.

## Raw series

### bare

- t=5s rss=46 heap=7 ext=2 ab=0 handles=1
- t=10s rss=46 heap=7 ext=2 ab=0 handles=1
- t=15s rss=46 heap=8 ext=2 ab=0 handles=1
- t=20s rss=46 heap=8 ext=2 ab=0 handles=1
- t=25s rss=47 heap=8 ext=2 ab=0 handles=1

### db

- t=5s rss=50 heap=8 ext=2 ab=0 handles=1
- t=10s rss=51 heap=8 ext=2 ab=0 handles=1
- t=15s rss=51 heap=8 ext=2 ab=0 handles=1
- t=20s rss=51 heap=8 ext=2 ab=0 handles=1
- t=25s rss=51 heap=8 ext=2 ab=0 handles=1

### http

- t=5s rss=96 heap=20 ext=4 ab=0 handles=3
- t=10s rss=100 heap=20 ext=4 ab=0 handles=3
- t=15s rss=100 heap=20 ext=4 ab=0 handles=3
- t=20s rss=101 heap=21 ext=4 ab=0 handles=3
- t=25s rss=101 heap=21 ext=4 ab=0 handles=3
