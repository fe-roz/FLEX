# The LAN server panel (parked)

FLEX used to talk to a separate LiDAR processing server on the network (the "LAN server"). Its panel did this:

- connect and disconnect, and show the server's status;
- draw or upload areas of interest and list them on the map;
- split an area into USGS process areas;
- run downloads, integrity checks and EPT builds, and log them;
- the queue manager: an all-areas table, reorder, mark an area irrelevant, start and stop the auto chain, generate missing process areas.

The page no longer loads this panel. Its jobs are done like this now:

- Processing on another computer: **Run on: server** with a FLEX worker (`worker.js`).
- Downloads, checks and builds: **Local LiDAR**, on this computer or on the worker (`lidar_local_api.js`).
- The LAN server's point clouds: still loaded, from the LiDAR pane under "Point clouds on a LAN server" (`cesium-datasources.js`, `api.js`).

The panel is kept here, as it was, because the queue manager extras (reorder, irrelevant, the all-areas table) have no replacement yet.

| File | What it was |
|---|---|
| `workflow-panel.js` | `setupWorkflowPanel(...)`, as `flex.js` called it before Dec 2026 (see that commit for the call and its arguments) |
| `panel.html` | The panel's markup from `index.html`: the workflow panel, the LAN server section (under Process step 3) and the queue manager window |
| `panel.css` | Its styles from `index.html` |

`api.js` (in `client/src/modules/`) still has the workflow state and the backend helpers this panel needs. `tools/test_workflow_panel.js` still tests the panel's pure functions, so the code keeps working.

To bring it back:

1. Put the markup and styles back into `index.html`.
2. Import `setupWorkflowPanel` in `flex.js` and call it as before.
3. Give `setupSelectionMonitor` and `setupCesiumInteractions` their workflow arguments again (Escape ends AOI drawing).
4. Call `initWorkflowPanel()`.
