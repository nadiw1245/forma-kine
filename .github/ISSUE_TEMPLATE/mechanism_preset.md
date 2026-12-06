---
name: New mechanism preset
about: Propose a parametric watertight mechanical assembly for examples/ and the studio
title: "[preset]: "
labels: enhancement
---

## Mechanism description
- Name & category (`Robotics`, `Linkage`, `Enclosure`, `Transmission`, `Linear`, `Fluid`, etc.):
- Joint type (`revolute`, `prismatic`, or coupled multi-part follower):
- Realistic interference defect & rectification parameter (`@param ... rectify`):

## Forma-Pipe script
Must satisfy `WT=ok NM=0 B=0` across every named solid, zero rest-pose clashes (`assert no_intersections()`), and pass all assertions after `forma-kine rectify`.

```forma
units("mm")
```
