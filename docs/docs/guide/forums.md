# Forums

The **Forums** (`/forums`) are a lightweight community forum, enabled via
**Admin → Settings → General → Enable forums**.

- **Categories** group **forums** (boards), which contain **threads**, each a sequence of
  **posts**.
- Players with the `forum_edit` permission can create and edit categories and threads, and
  moderate posts (delete, etc.).
- Signed-in players can browse, read and reply where their permissions allow.
- To reply to a specific post, use the **quote** button on that post: it inserts the quoted
  message as a blockquote in the reply editor, with a link back to the original, and scrolls
  the editor into view. Very long posts are trimmed in the quote.
- Posts are written in Markdown: images render inline, and a video link on its own line
  becomes a player. YouTube (including `youtu.be` and Shorts) and Vimeo links are
  embedded, as are direct `.mp4`, `.webm` and `.mov` links and video files uploaded to your
  own asset storage. Labelled links, such as `[the clip](https://youtu.be/…)`, stay links,
  and raw `<iframe>` markup is stripped — paste the video URL instead.
- A player's profile page shows their **Recent Forum Activity**: the last five threads they posted
  in, one row per thread, newest first, each linking to their post in that thread. Threads the
  viewer is not allowed to read are left out, and the list is hidden when forums are disabled or
  the viewer has no forum read permission.
- Paging is kept in the URL (`?pageIndex=…&pageSize=…`), so a page can be linked to or
  bookmarked.

New activity can be posted to Discord, and your [forum signature and profile-signing](settings.md#forums)
are configured in your settings.

:::note
The forums are still a work-in-progress area; some moderation flows may evolve.
:::
