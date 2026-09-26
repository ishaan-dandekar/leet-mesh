# LeetMesh

LeetMesh is a Discord-integrated LeetCode community system.

## Planned capabilities

- Discord ↔ LeetCode account linking
- Browser-extension-based live coding activity
- Same-problem detection with LeetCode topics/tags
- XP, levels, streaks and achievements
- Server leaderboards and profiles
- Discord roles and notifications tied to coding activity

## Architecture

```
Browser Extension
      │
      │ HTTPS
      ▼
Cloudflare Worker ───────► Discord
      │
      ├── D1
      └── Durable Objects
      │
      ▼
  LeetCode
```

The project is intentionally being built incrementally. Each feature will be verified before the next layer is added.
