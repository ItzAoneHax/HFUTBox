"""Windows adapter for the same ddddocr model and charset as Android CaptchaOcr."""
import io
import json
import re
from itertools import groupby
from pathlib import Path

import numpy as np
import onnxruntime as ort
from PIL import Image


class DesktopOcr:
    def __init__(self):
        root = Path(__file__).resolve().parent
        self.charset = json.loads((root / 'ocr_charset.json').read_bytes())['charset']
        options = ort.SessionOptions()
        options.intra_op_num_threads = 1
        # The old model declares a 2-D output but returns [steps, batch, classes].
        options.log_severity_level = 3
        self.session = ort.InferenceSession((root / 'ocr_old.onnx').read_bytes(),
                                            options, providers=['CPUExecutionProvider'])
        self.input = self.session.get_inputs()[0].name

    def classification(self, data):
        with Image.open(io.BytesIO(data), formats=('PNG', 'JPEG')) as image:
            width = image.width * 64 // image.height
            if image.width * image.height > 2_000_000 or not 1 <= width <= 1024:
                return ''
            gray = image.convert('RGB').resize((width, 64), Image.Resampling.BILINEAR).convert('L')
            pixels = np.asarray(gray, dtype=np.float32)[None, None] / 255
        scores = self.session.run(None, {self.input: pixels})[0]
        if scores.ndim != 3 or scores.shape[1:] != (1, len(self.charset)):
            return ''
        # CTC collapses adjacent repeats before dropping the blank class.
        ids = scores.argmax(axis=-1).ravel()
        code = ''.join(self.charset[i] for i, _ in groupby(ids) if i)
        return code if re.fullmatch('[a-zA-Z0-9]{4}', code) else ''
