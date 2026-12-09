
name: Fetch Nusuk Invite Codes

on:
  schedule:
    - cron: '*/15 * * * *'
  workflow_dispatch:

permissions:
  contents: write

jobs:
  update-codes:
    runs-on: ubuntu-latest

    steps:
      - name: Checkout repository
        uses: actions/checkout@v4

      - name: Set up Node.js
        uses: actions/setup-node@v4
        with:
          node-version: '20'

      - name: Fetch latest NG codes
        env:
          X_BEARER_TOKEN: ${{ secrets.X_BEARER_TOKEN }}
          RSS_FEEDS: ${{ secrets.RSS_FEEDS }}
        run: node fetch_codes.mjs

      - name: Commit and push updated codes
        run: |
          if [ -n "$(git status --porcelain codes.json)" ]; then
            git config user.name "github-actions[bot]"
            git config user.email "41898282+github-actions[bot]@users.noreply.github.com"
            git add codes.json
            git commit -m "chore: update Nusuk invite codes"
            git push
          else
            echo "No changes to codes.json"
          fi
