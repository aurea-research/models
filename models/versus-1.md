# Aurea Versus 1

Identifier `aurea-versus-1` • In development

Aurea Versus 1 is an experimental model for code completion. In fill in the middle, the model receives the prefix and suffix around the cursor and predicts the missing span.

## Intended use

Versus focuses on short code insertions. Review every suggestion before adding it to a codebase. The training workflow uses an existing Qwen checkpoint for experimentation. Checkpoint details for a specific run belong in its training configuration.

## Evaluation and distribution

There are no published Aurea weights, model size claims, latency targets validated by benchmark, or minimum hardware requirements. The training guide documents evaluation on held out samples, including exact match, latency, and throughput. Report the dataset revision, hardware, inference settings, and baseline with any future results.

The instructions for loading a local GGUF apply to an artifact built or obtained separately.

[Aurea Training](https://github.com/aurea-research/training) · [Aurea Research](https://github.com/aurea-research/research)
