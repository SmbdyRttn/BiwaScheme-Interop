(define pi (* 4 (atan 1)))

(define (add1 value)
  (+ value 1))

(define (sub1 value)
  (- value 1))

(define (square x)
  (* x x))

(define (cube x)
  (* x x x))

(define (clamp x minimum maximum)
  (max minimum (min x maximum)))

(define (lerp a b t)
  (+ a (* (- b a) t)))

(define (degrees->radians degrees)
  (* degrees (/ pi 180)))

(define (radians->degrees radians)
  (* radians (/ 180 pi)))