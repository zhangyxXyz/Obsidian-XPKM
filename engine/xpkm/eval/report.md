# XPKM 4-Group Retrieval Benchmark Report (Desensitized Reference)

- **Corpus**: Synthetic Demo Vault (`demo/`, 100% fictional test notes & network examples)
- **Evaluation Cases**: `30` total (`26` positive across 5 categories + `4` out-of-corpus refusal)
- **Run Command**: `python eval/run_eval.py --vault <path-to-demo-vault>`

## Overall 4-Group Reference Metrics

| Group | Recall@5 | Graph Recall@5 (+1-hop) | MRR@5 | Top-1 Precision | Refusal Accuracy |
| --- | ---: | ---: | ---: | ---: | ---: |
| **FTS5** | `0.9615` | `0.9615` | `0.9423` | `0.9231` | `0.0000` |
| **Vector** | `1.0000` | `1.0000` | `0.9808` | `0.9615` | `0.7500` |
| **Hybrid (RRF)** | `1.0000` | `1.0000` | `1.0000` | `1.0000` | `0.0000` |
| **Hybrid + d3-nano** | `1.0000` | `1.0000` | `0.9487` | `0.9231` | `1.0000` |

> Note: Raw benchmark traces tied to private vaults were purged prior to public release. Re-run `eval/run_eval.py` against `demo/` with your local embedding/rerank endpoint to regenerate `eval/report.json`.
