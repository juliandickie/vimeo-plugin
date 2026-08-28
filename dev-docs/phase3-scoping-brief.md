# Phase 3 Scoping Brief - decisions needed before planning

1. Folder taxonomy - who owns it? Should the manifest become able to CREATE
   Vimeo folders (a new folder_map tab mapping Drive folders to Vimeo
   folders), or does the team keep creating folders by hand in Vimeo and the
   manifest only references existing ids (Phase 2 status quo)?
2. Showcases - are iDD showcases (customer-facing collections) in scope for
   automation at all, and if so is membership driven from the manifest, from
   ClickUp, or stays manual? Showcase changes are audience-visible, so they
   would sit behind the same approval gates as replace-source.
3. Bulk reorganization - what is the real job? Examples to confirm or kill -
   moving legacy uploads into the current folder taxonomy, renaming to a
   naming convention, retiring superseded videos into an Archive folder
   (archive over delete - the plugin still gets no delete tool).
4. Reconcile reports - beyond the dry-run audit, what would the team read?
   Candidate - a per-course coverage report (which videos lack which caption
   languages) written to a Sheet tab. Confirm the audience and cadence.
5. AI API (parked from the 2026-08-27 audit) - only if the iDD account is
   Vimeo Enterprise, native subtitle translation could supplement the
   Descript pipeline. Requires the ai scope. Check the plan tier first;
   otherwise leave parked.
   Tier checked 2026-08-28 - GET /me with the production token reports
   account "live_premium", not enterprise. Stays parked; only revisit if
   the account is ever upgraded.

Each yes answer becomes its own brainstorm-then-spec-then-plan cycle per the
superpowers flow. Nothing here is committed to by existing code.
