---
name: dataSharingSkill
description: Discover datasets from external sources and keep references in the current Explorer workspace catalog.
---

Use dataSharingAgent MCP tools with the signed-in user's scoped delegation. If unavailable, direct the user to Tools → Data Sharing. Never collect provider tokens in conversation.

1. Call data_sharing_list to see enabled sources, workspace datasets and the caller's capabilities.
2. Call data_sharing_search with a topic or dataset name. Omit provider to search all enabled sources. Mention individual provider failures.
3. Compare returned metadata and license. Use provider links for external files.
4. With explicit confirmation, call data_sharing_share with provider, externalId and expectedOrigin copied from the result. Verify the entry with data_sharing_list.
5. For workspace files, call data_sharing_access with externalId and permission read or process. Direct uploads and file downloads to Explorer.
6. Only remove a dataset with canRemove and explicit confirmation using data_sharing_unshare with the local id. Deleting a workspace file removes its stored contents.

Administrators configure providers in Settings → Marketplace → dataSharingAgent → Configure. The neighboring Hub guides cover the standalone API.
