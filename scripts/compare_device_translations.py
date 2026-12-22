"""GT-02. Offline, CPU-only comparison of two local CT2 models. No publication."""
import hashlib
import json
from pathlib import Path
import time

import ctranslate2
import sentencepiece

ROOT = Path(__file__).resolve().parents[1] / "scratch" / "gt-02"
MODELS = {
    "m2m": "d6703dd9f920ff896e45c3d97b490761bed5944937b90bbe6a7245f5652542d4",
    "small": "24e8b51720b7267cfd8faacedce50128bf11c4327f039632a494deb5e1c421f6",
}
TARGETS = ["en", "ja", "zh-Hans", "ar", "es", "id"]


def run(model, digest, data):
    folder = ROOT / model
    with (folder / "model.bin").open("rb") as f:
        if hashlib.file_digest(f, "sha256").hexdigest() != digest:
            raise ValueError("Wrong model")
    sp = sentencepiece.SentencePieceProcessor(model_file=str(folder / "sentencepiece.bpe.model"))
    translator = ctranslate2.Translator(str(folder), device="cpu", compute_type="int8",
                                        intra_threads=3, inter_threads=1)
    parts = [sp.encode(line, out_type=str) for line in data["source"]]
    for locale in TARGETS:
        out = ROOT / f"{model}-{locale}.json"
        if out.exists():
            raise FileExistsError(out.name)
        started = time.monotonic()
        target = "__zh__" if locale == "zh-Hans" else f"__{locale}__"
        # M2M100 prefixes the decoder. SMaLL-100 conditions the encoder on the target.
        inputs = [["__ko__" if model == "m2m" else target, *line, "</s>"] for line in parts]
        prefix = [[target] for _ in parts] if model == "m2m" else None
        rows = translator.translate_batch(inputs, target_prefix=prefix, beam_size=2,
                                          max_batch_size=16, max_decoding_length=160,
                                          no_repeat_ngram_size=4)
        segments = []
        for row in rows:
            tokens = row.hypotheses[0]
            if prefix and tokens[:1] != [target]:
                raise ValueError("Wrong decoder prefix")
            segments.append(sp.decode(tokens[1:] if prefix else tokens).strip())
        elapsed = round(time.monotonic() - started, 2)
        payload = {"locale": locale, "model": model, "versionId": data["versionId"],
                   "seconds": elapsed, "segments": segments}
        with out.open("x", encoding="utf8") as file:
            json.dump(payload, file, ensure_ascii=False, indent=2)
        print(model, locale, len(segments), "segments", elapsed, "s", flush=True)


if __name__ == "__main__":
    source = json.loads((ROOT / "source.json").read_text(encoding="utf-8-sig"))
    if (source["src"] != "ko" or source["number"] != 1 or str(source["workId"]) != "32"
            or not source["source"] or not all(isinstance(s, str) and s.strip() and len(s) < 512
                                              for s in source["source"])):
        raise ValueError("Check pilot source")
    for name, sha in MODELS.items():
        run(name, sha, source)
