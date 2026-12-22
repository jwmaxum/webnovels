"""GT-03. Run *installed* models only. All author material stays under scratch."""
import argparse
from collections import Counter
import hashlib
import json
from pathlib import Path
import re
from time import monotonic

from compare_device_translations import MODELS, TARGETS, ROOT

OUT = ROOT.parent / "gt-03"
WEIGHTS = {
    **MODELS,
    "madlad": "77b9fd9ab97c1259d07089b5f854393dad81bc5fb5647d3f9a5d101c94f40daa",
}


def read(file):
    return json.loads(file.read_text(encoding="utf-8-sig"))


def check_terms(items):
    if not isinstance(items, list) or len(items) > 100:
        raise ValueError("Invalid glossary")
    mapping = {}
    for entry in items:
        for field, limit in [("source", 80), ("target", 120)]:
            value = entry[field]
            if (not isinstance(value, str) or not value or value != value.strip()
                    or len(value) > limit or re.search(r"[\x00-\x1f\x7f<>=]", value)):
                raise ValueError("Invalid term")
        if entry["source"] in mapping:
            raise ValueError("Duplicate term")
        mapping[entry["source"]] = entry["target"]
    return mapping


def prepare(lines, mapping):
    # Short numeric placeholders survive SentencePiece much better than English tags.
    # Never restore terms if the model changed, moved across rows or duplicated a token.
    occupied = set(re.findall(r"(?=(\d{5}))", " ".join(lines + list(mapping.values()))))
    markers = (str(i) for i in range(71341, 99000) if str(i) not in occupied)
    divider = next(markers)
    terms = {}
    pattern = re.compile("|".join(re.escape(k) for k in sorted(mapping, key=len, reverse=True)))

    def replace(match):
        key = next(markers)
        terms[key] = mapping[match[0]]
        return " " + key + " "

    masked = [pattern.sub(replace, s) if mapping else s for s in lines]
    return masked, terms, divider


def unmask(value, expected, terms, divider):
    if not value or divider in value or len(value) > 8000:
        return None
    digits = re.compile(r"(?<![0-9])[0-9]{5}(?![0-9])")
    if Counter(digits.findall(value)) != Counter(digits.findall(expected)):
        return None
    if any(key in value and key not in expected for key in terms):
        return None
    text = digits.sub(lambda m: terms.get(m[0], m[0]), value).strip()
    if any(key in text for key in terms):
        return None
    return text or None


def batches(lines, previous):
    # Keep title apart. Each following passage has a neighbor, except at length limits.
    # An explicitly supplied previous episode may provide one extra, discarded opening row.
    yield [0]
    i = 1
    while i < len(lines):
        group = [-1] if i == 1 and previous else []
        group.append(i)
        i += 1
        while i < len(lines) and len(group) < 3 and sum(len(previous if j == -1 else lines[j]) for j in group) + len(lines[i]) <= 185:
            group.append(i)
            i += 1
        yield group


def contextual(source, mapping, previous, infer):
    lines = list(source)
    masked, terms, sep = prepare(lines + ([previous] if previous else []), mapping)
    groups = list(batches(masked[:len(lines)], previous))
    requests = [(" " + sep + " ").join(masked[j] for j in group) for group in groups]
    output = [None] * len(lines)
    modes = [""] * len(lines)
    for group, raw in zip(groups, infer(requests), strict=True):
        parts = raw.split(sep)
        if len(parts) != len(group):
            continue
        restored = [unmask(part, masked[i], terms, sep) for i, part in zip(group, parts)]
        if all(restored):
            for i, text in zip(group, restored):
                if i >= 0:
                    output[i] = text
                    modes[i] = "context" if len(group) > 1 else "single"
    retry = [i for i, value in enumerate(output) if not value]
    if retry:
        for i, raw in zip(retry, infer([masked[j] for j in retry]), strict=True):
            output[i] = unmask(raw, masked[i], terms, sep)
            modes[i] = "single"
    # A broken marker must never enter the draft. Re-run on the original, flag for review.
    plain = [i for i, value in enumerate(output) if not value]
    if plain:
        for i, raw in zip(plain, infer([source[j] for j in plain]), strict=True):
            output[i] = raw
            modes[i] = "unprotected"
    return output, modes


def engine(model):
    import ctranslate2
    import sentencepiece

    folder = (ROOT if model in MODELS else OUT) / model
    with (folder / "model.bin").open("rb") as f:
        if hashlib.file_digest(f, "sha256").hexdigest() != WEIGHTS[model]:
            raise ValueError("Wrong model")
    sp = sentencepiece.SentencePieceProcessor(model_file=str(folder / (
        "spiece.model" if model == "madlad" else "sentencepiece.bpe.model")))
    translator = ctranslate2.Translator(str(folder), device="cpu", compute_type="int8",
                                        intra_threads=3, inter_threads=1)

    def translate(locale, lines):
        tag = "zh" if locale == "zh-Hans" else locale
        target = f"__{tag}__"
        prefix = None
        if model == "madlad":
            inputs = [sp.encode(f"<2{tag}> {line}", out_type=str) + ["</s>"] for line in lines]
        else:
            enc = target if model == "small" else "__ko__"
            inputs = [[enc, *sp.encode(line, out_type=str), "</s>"] for line in lines]
            if model != "small":
                prefix = [[target] for _ in lines]
        if any(len(tokens) > 512 for tokens in inputs):
            raise ValueError("Source too long, split before translating")
        rows = translator.translate_batch(inputs, target_prefix=prefix, beam_size=2,
                                          max_batch_size=16, max_decoding_length=160,
                                          no_repeat_ngram_size=4)
        result = []
        for row in rows:
            tokens = row.hypotheses[0]
            if prefix and tokens[:1] != [target]:
                raise ValueError("Wrong decoder prefix")
            result.append(sp.decode(tokens[1:] if prefix else tokens).strip())
        return result

    return translate


def run(model, raw, previous_file=None):
    data = read(ROOT / "source.json")
    if (data["src"] != "ko" or not data["source"] or len(data["source"]) > 1024 or
            not all(isinstance(s, str) and s.strip() and len(s) < 512 for s in data["source"])):
        raise ValueError("Invalid source")
    previous = ""
    if previous_file:
        prior = read(previous_file)
        if (prior["workId"] != data["workId"] or prior["src"] != data["src"]
                or prior["number"] != data["number"] - 1 or prior["number"] < 1
                or prior["episodeId"] == data["episodeId"]):
            raise ValueError("Invalid previous episode")
        previous = prior["source"][-1][-90:]
    glossary = None if raw else read(OUT / "glossary.json")
    if glossary is not None and any(data[k] != glossary[k] for k in ("workId", "src")):
        raise ValueError("Wrong work or source language")
    translate = engine(model)
    for locale in TARGETS:
        mode = "raw" if raw else "assisted"
        out = OUT / f"{model}-{mode}-{locale}.json"
        if out.exists():
            raise FileExistsError(out.name)
        started = monotonic()
        mapping = {} if raw else check_terms(glossary["terms"][locale])
        if raw:
            rows = translate(locale, data["source"])
            modes = ["raw"] * len(rows)
        else:
            rows, modes = contextual(data["source"], mapping, previous, lambda parts: translate(locale, parts))
        elapsed = round(monotonic() - started, 2)
        if len(rows) != len(data["source"]):
            raise ValueError("Segments lost")
        payload = {"locale": locale, "model": model, "versionId": data["versionId"],
                   "seconds": elapsed, "segments": rows, "modes": modes}
        with out.open("x", encoding="utf8") as file:
            json.dump(payload, file, ensure_ascii=False, indent=2)
        print(model, mode, locale, elapsed, "s", dict(Counter(modes)), flush=True)


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("model", choices=WEIGHTS)
    cli.add_argument("--raw", action="store_true")
    cli.add_argument("--previous", type=Path)
    args = cli.parse_args()
    run(args.model, args.raw, args.previous)
