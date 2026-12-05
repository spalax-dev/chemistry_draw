# Architecture Decision Records

Decisions that shape the 0.x line. Each record states the context, the decision
and the consequences we accept. Reconstructed records say so explicitly and give
the date they were derived from the code.

| ID   | Title                                          | Status   |
| ---- | ---------------------------------------------- | -------- |
| 0001 | Adopt the two-stage harness on the 0.x line    | accepted |
| 0002 | Pin Ketcher 3.21 and carry a patch             | accepted |
| 0003 | Run chemistry in a native sidecar, not in WASM | accepted |
| 0004 | Ship the statically linked AppImage runtime    | accepted |
| 0005 | Keep the Wayland client stack on the host      | accepted |

Add a new record for every decision that changes a contract, a dependency pin or
the delivery model. Do not edit an accepted record; supersede it with a new one.
