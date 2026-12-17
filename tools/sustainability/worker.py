# SPDX-License-Identifier: MPL-2.0
"""One-shot adapter. Only raw RGBA bytes or an analytical source enter the worker."""
import json
import math
import sys
import traceback


def ocr(rgba, width, height):
    import numpy as np
    from rapidocr_onnxruntime import RapidOCR

    # Detection runs in BGR. Preserve page coordinates for the overlay.
    raster = np.frombuffer(rgba, dtype=np.uint8).reshape((height, width, 4))
    image = np.ascontiguousarray(raster[:, :, 2::-1])
    engine = RapidOCR(intra_op_num_threads=3, inter_op_num_threads=1, max_side_len=3072,
                      det_limit_side_len=2048, det_limit_type="max", text_score=0.5)
    result, _ = engine(image)
    labels = []
    for box, text, score in result or []:
        if not text.strip() or score < 0.5:
            continue
        def point(i):
            return [max(0, min(1, box[i][0] / width)), max(0, min(1, box[i][1] / height))]
        labels.append(dict(text=text[:256], start=point(3), end=point(2),
                           height=math.dist(box[0], box[3]) / height, source="ocr"))
    return labels


def run(route, options, payload):
    if route == "/v1/ocr":
        return ocr(payload, **options)
    if route == "/v1/ai":
        from plan_ai import analyse_rgba
        return analyse_rgba(payload, **options)
    if route == "/v1/energy":
        from energy import build
        return build(json.loads(payload))
    if route == "/v1/cfd":
        from cfd import build, clean, decode
        data = decode(payload)
        if not isinstance(data, dict):
            raise ValueError("Invalid CFD record.")
        if "operation" not in data:
            return build(data)
        if data["operation"] == "clean":
            return clean(data)
        from cfd_manual import propose, repair
        if data["operation"] == "propose":
            return propose(data)
        if data["operation"] == "repair":
            return repair(data)
        raise ValueError("Unknown CFD mesh operation.")
    raise ValueError("Unknown job.")


if __name__ == "__main__":
    try:
        answer = json.dumps(run(sys.argv[1], json.loads(sys.argv[2]), sys.stdin.buffer.read()), allow_nan=False)
    except Exception as error:
        traceback.print_exc(file=sys.stderr)
        answer = json.dumps(dict(error=str(error)[:500] or "Analysis failed."))
    sys.stdout.flush()
    sys.stdout.buffer.write(b"\nIFCLITE_RESULT\n" + answer.encode())
