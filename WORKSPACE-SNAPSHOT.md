# Preserved parent workspace

The former `workspace-snapshot` branch imported the previously uncommitted implementation from the parent local Proof folder. Its source was copied without changing the original working tree or running app. The imported source and its existing tests passed 79/79 unit/integration tests in the isolated snapshot.

The import was organized into topical commits made at publication time. These timestamps describe the import, not the earlier coding sessions. The original foundation commit is retained.

This implementation has an alternate workbench, licensed demo interface, diff reader, and additional regression tests. It has now been reconciled into `main` with the repository-adapter/GitHub-connector integration and the later dashboard features. Overlapping files retain the newer fixes; the original snapshot commits remain in main’s history. Build and browser verification for this alternate branch are not claimed by the unit-test result.

Private environment files, generated archives, runtime databases, local assistant settings and dependency directories were excluded. The additional ignore rules only protect publication artifacts; no business tests were weakened or removed.
