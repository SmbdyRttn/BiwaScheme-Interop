(define null '())

(define (remove-at items index)
  (cond [(null? items) '()]
        [(zero? index) (cdr items)]
        [else (cons (car items) (remove-at (cdr items) (- index 1)))]))