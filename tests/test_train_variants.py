import hashlib
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import torch

import train_variants as tv


class TrainingTests(unittest.TestCase):
    def test_only_the_two_fit_splits_are_loaded(self):
        with patch.object(tv, "read_split", return_value=None) as load:
            tv.load_training_data()
        self.assertEqual([(call.args[0].name, call.args[1]) for call in load.call_args_list],
                         [("train.jsonl", 77558), ("validation.jsonl", 7905)])

    def test_hash_and_size_checked_before_fitting(self):
        data = json.dumps({"features": [1] * 842, "featureEncoding": "canonical",
                           "targetValue": 0.25}).encode()
        digest = hashlib.sha256(data).hexdigest()
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "train.jsonl"
            path.write_bytes(data)
            x, y = tv.read_split(path, 1, digest)
            self.assertEqual(x.dtype, torch.uint8)
            self.assertEqual(y.item(), 0.25)
            with self.assertRaises(ValueError):
                tv.read_split(path, 2, digest)
            path.write_bytes(data + b"\n")
            with self.assertRaises(ValueError):
                tv.read_split(path, 1, digest)

    def test_control_is_blind_after_export_and_does_not_change_the_next_fit(self):
        torch.set_num_threads(1)
        torch.manual_seed(53)
        data = torch.randint(0, 2, (32, 842), dtype=torch.uint8)
        original = data.clone()
        targets = torch.rand(32)
        sample = (data, targets)
        blind, epoch, losses = tv.fit(sample, sample, 53, True, epochs=3)
        self.assertEqual(epoch, 1 + losses.index(min(losses)))
        self.assertEqual(tv.validation_mse(blind, sample, True), min(losses))
        self.assertTrue(all(row[-5:] == [0] * 5 for row in blind.export()["hiddenWeights"]))
        self.assertTrue(torch.equal(blind(data.float()), blind(tv.inputs(data, True))))
        self.assertTrue(torch.equal(data, original))
        with patch.object(tv, "validation_mse", side_effect=[0.3, 0.4, 0.5]):
            rules, epoch, _ = tv.fit(sample, sample, 53, False, epochs=3)
        one, _, _ = tv.fit(sample, sample, 53, False, epochs=1)
        self.assertEqual(epoch, 1)
        self.assertEqual(rules.export(), one.export())
        self.assertTrue(any(row[-5:] != [0] * 5 for row in rules.export()["hiddenWeights"]))
