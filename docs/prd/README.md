# PRD extracts

Local copy of the illustrated PRD so we do not need to re-parse the PDF during implementation.

| Path | Contents |
| --- | --- |
| [`BUILD_CONTEXT.md`](BUILD_CONTEXT.md) | Compact “what we are building” for engineering sessions |
| [`diagrams/`](diagrams/) | Cropped diagrams from the PDF (architecture graph is reused as the reference-system example) |
| [`pages/`](pages/) | Full 19-page renders at 150 dpi |

Canonical illustrated document: [`../../Spring_Boot_Runtime_Explorer_PRD_v0.1.pdf`](../../Spring_Boot_Runtime_Explorer_PRD_v0.1.pdf)  
Searchable working spec: [`../../PRD.md`](../../PRD.md)

If the PDF changes, re-render pages with `pdftoppm -png -r 150` and recrop diagrams.
