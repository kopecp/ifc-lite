# SPDX-License-Identifier: MPL-2.0
from http.client import HTTPConnection
from threading import Thread
import unittest
from server import Handler, ThreadingHTTPServer, options


class AnalysisBridge(unittest.TestCase):
    def test_only_viewer_origins_can_submit_jobs(self):
        with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server:
            thread = Thread(target=server.serve_forever)
            thread.start()
            try:
                def request(method="POST", host="127.0.0.1:8766", origin="http://127.0.0.1:5173", marker="1"):
                    connection = HTTPConnection(*server.server_address, timeout=5)
                    try:
                        connection.request(method, "/v1/ocr?width=500&height=200", b"short", {
                            "Origin": origin, "Host": host, "X-IFC-Lite-Analysis": marker,
                            "Content-Type": "application/octet-stream"})
                        response = connection.getresponse()
                        return response.status, response.getheader("Access-Control-Allow-Origin")
                    finally:
                        connection.close()
                self.assertEqual(request(method="OPTIONS"), (204, "http://127.0.0.1:5173"))
                self.assertEqual(request(origin="https://example.com"), (403, None))
                self.assertEqual(request(host="example.com")[0], 403)
                self.assertEqual(request(marker="")[0], 403)
                self.assertEqual(request()[0], 400, "Dimensions must match before the worker starts.")
            finally:
                server.shutdown()
                thread.join()

    def test_only_known_device_and_bounded_dimensions(self):
        scale = "width=2&height=3&metresPerPixel=.01&minLength=.5&minThickness=.06&maxThickness=.5"
        self.assertEqual(options("/v1/ai", scale, 24)["device"], "auto")
        with self.assertRaises(ValueError):
            options("/v1/ai", scale + "&device=invalid", 24)
        with self.assertRaises(ValueError):
            options("/v1/ai", scale.replace(".01", "inf"), 24)
        with self.assertRaises(ValueError):
            options("/v1/ocr", "width=4096&height=1", 4096 * 4)


if __name__ == "__main__":
    unittest.main()
